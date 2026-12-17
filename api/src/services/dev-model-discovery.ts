import type { PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere, executorTakesWork } from '@nessie/executor-manage'
import { createMcpSecretResolver, DEV_T3_CATALOG_ID, readDevT3Connection } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  ExecutorCodingModelCatalogSchema,
  ExecutorLocalMcpReportSchema,
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  isExecutorLocalWeightsSource,
  ObservedLocalModelSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  cleanDevModelPreferenceText,
  DevModelSourceModelSchema,
  inferDevModelVendor,
  isAliasModelSlug,
  sortEffortTokens,
  truncateUtf16Safe,
  type DevModelDiscoverySource,
  type DevModelSourceModel,
  type DevModelVendor,
} from '@nessie/schemas/dev-model-preferences'

const EFFORT_OPTION_KEYS = new Set(['effort', 'reasoning_effort', 'reasoningEffort', 'thought_level', 'reasoning'])
const FATAL_T3_CONSTRAINTS = new Set([
  'Provider instance is disabled.',
  'Provider executable is not installed.',
  'Provider is not authenticated.',
  'Provider status is error.',
  'Provider driver is unavailable.',
])
const LOCAL_FRESH_MS = 60_000
const DISCOVERY_DEADLINE_MS = 4_000
const MAX_TEAM_EXECUTORS = 200
const MAX_TEAM_ENVIRONMENTS = 20
const MAX_LOCAL_HOSTS = 50

const safeRawString = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * Sanitizes and UTF-16-safely clamps a discovered model, then validates it against
 * `DevModelSourceModelSchema` so astral/emoji or malformed inputs never poison the team cache.
 */
export const sanitizeSourceModel = (input: {
  slug: string
  displayName: string
  vendor: DevModelVendor
  kind: 'live' | 'alias'
  efforts: readonly string[]
  where?: string | null
}): DevModelSourceModel | null => {
  const slug = cleanDevModelPreferenceText(input.slug)
  if (!slug || slug.length > 120) return null
  const cleanedName = truncateUtf16Safe(cleanDevModelPreferenceText(input.displayName) || slug, 160)
  if (!cleanedName) return null
  const cleanedWhere = input.where ? truncateUtf16Safe(cleanDevModelPreferenceText(input.where), 160) : null
  const candidate = {
    slug,
    displayName: cleanedName,
    vendor: input.vendor,
    kind: input.kind,
    efforts: sortEffortTokens(input.efforts),
    ...(cleanedWhere ? { where: cleanedWhere } : {}),
  }
  const parsed = DevModelSourceModelSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

export type DiscoveryEntitlementCompleteness = {
  executor_cli: boolean
  t3_env: boolean
  local_host: boolean
}

export type DiscoverySnapshot = {
  startedAt: string
  connectedComputers: number
  onlineComputers: number
  incomplete: boolean
  observedSources: Record<string, DevModelDiscoverySource>
  onlineSourceIds: Set<string>
  entitledSourceIds: Set<string>
  entitledExecutorIds: Set<string>
  freshCatalogExecutorIds: Set<string>
  unreachableSourceIds: Set<string>
  entitlementComplete: DiscoveryEntitlementCompleteness
}

export type DiscoverTeamDevModelsOptions = {
  deadlineMs?: number
  readOnly?: boolean
  connectT3?: typeof readDevT3Connection
}

const raceDeadline = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) {
    promise.catch(() => undefined)
    return Promise.reject(new Error('DISCOVERY_DEADLINE_EXCEEDED'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      promise.catch(() => undefined)
      reject(new Error('DISCOVERY_DEADLINE_EXCEEDED'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export const discoverTeamDevModels = async (
  deps: { prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput },
  actor: AuthorizedActionContext,
  teamId: string,
  now = new Date(),
  options: DiscoverTeamDevModelsOptions = {},
): Promise<DiscoverySnapshot> => {
  const { prisma, encryptionKeyRing } = deps
  const organizationId = actor.tenant.organizationId
  const startedAt = now.toISOString()
  const deadlineMs = options.deadlineMs ?? DISCOVERY_DEADLINE_MS
  const connectT3 = options.connectT3 ?? readDevT3Connection
  const readOnly = Boolean(options.readOnly)
  const deadlineController = new AbortController()
  const deadlineTimer = setTimeout(() => deadlineController.abort(), deadlineMs)

  const observedSources = new Map<string, DevModelDiscoverySource>()
  const onlineSourceIds = new Set<string>()
  const entitledSourceIds = new Set<string>()
  const entitledExecutorIds = new Set<string>()
  const freshCatalogExecutorIds = new Set<string>()
  const unreachableSourceIds = new Set<string>()
  const entitlementComplete: DiscoveryEntitlementCompleteness = {
    executor_cli: false,
    t3_env: false,
    local_host: false,
  }
  const connectedComputerIds = new Set<string>()
  const onlineComputerIds = new Set<string>()
  let incomplete = false
  const labelById = new Map<string, string>()

  try {
    // Enumerate ALL three DB entitlements BEFORE slow network T3 RPCs so a T3 timeout
    // can never starve local-host or executor entitlement resolution and pruning.

    // 1. Strictly team-shared, non-revoked executors in the selected team.
    try {
      const teamScope = await raceDeadline(
        executorInSelectedTeamWhere(prisma, { organizationId, teamId }),
        deadlineController.signal,
      )
      const rawExecutors = await raceDeadline(
        prisma.executor.findMany({
          where: {
            AND: [teamScope],
            organizationId,
            scopeKind: { not: 'private' },
            removedAt: null,
            status: { notIn: ['revoked', 'pending_pairing'] },
          },
          select: {
            id: true,
            label: true,
            status: true,
            lastSeenAt: true,
            ownerPausedAt: true,
            removedAt: true,
            localMcp: true,
          },
          orderBy: [{ label: 'asc' }, { id: 'asc' }],
          take: MAX_TEAM_EXECUTORS + 1,
        }),
        deadlineController.signal,
      )
      if (rawExecutors.length > MAX_TEAM_EXECUTORS) {
        incomplete = true
      } else {
        entitlementComplete.executor_cli = true
      }
      const executors = rawExecutors.slice(0, MAX_TEAM_EXECUTORS)
      for (const executor of executors) {
        entitledExecutorIds.add(executor.id)
        labelById.set(executor.id, executor.label)
        const computerId = `exec:${executor.id}`
        connectedComputerIds.add(computerId)
        const isOnline = executorTakesWork(executor, now)
        if (isOnline) onlineComputerIds.add(computerId)

        const report = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp)
        const bridge = report.data?.find(
          (entry) => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && entry.available,
        )
        const catalog = ExecutorCodingModelCatalogSchema.safeParse(bridge?.codingModelCatalog).data
        if (!catalog) continue
        freshCatalogExecutorIds.add(executor.id)
        const checkedAt = catalog.checkedAt || (executor.lastSeenAt ?? now).toISOString()
        for (const providerKey of ['claude', 'codex'] as const) {
          const provider = catalog.providers[providerKey]
          if (!provider || provider.status !== 'listed') continue
          const sourceId = `exec-cli:${executor.id}:${providerKey}`
          entitledSourceIds.add(sourceId)
          if (isOnline) onlineSourceIds.add(sourceId)
          const modelsMap = new Map<string, DevModelSourceModel>()
          for (const model of provider.models) {
            if (model.selectable === false) continue
            const rawEfforts = (model.efforts ?? [])
              .filter((item) => item.selectable !== false)
              .map((item) => item.level)
            const advertisedAlias = typeof model.resolvedModel === 'string' && model.resolvedModel !== model.id
              ? true
              : null
            const sanitized = sanitizeSourceModel({
              slug: model.id,
              displayName: model.displayName || model.id,
              vendor: inferDevModelVendor(model.id, providerKey),
              kind: isAliasModelSlug(model.id, advertisedAlias) ? 'alias' : 'live',
              efforts: rawEfforts,
            })
            if (sanitized) modelsMap.set(sanitized.slug, sanitized)
          }
          observedSources.set(sourceId, {
            sourceId,
            sourceKind: 'executor_cli',
            computerId,
            checkedAt,
            models: Object.fromEntries(modelsMap),
          })
        }
      }
    } catch {
      incomplete = true
    }

    // 2. Team-shared local inference hosts (resolved before T3 RPCs so revoked hosts always prune).
    try {
      if (entitledExecutorIds.size === 0) {
        if (entitlementComplete.executor_cli) entitlementComplete.local_host = true
      } else {
        const freshAfter = new Date(now.getTime() - LOCAL_FRESH_MS)
        const rawHosts = await raceDeadline(
          prisma.localInferenceHost.findMany({
            where: {
              organizationId,
              executorId: { in: [...entitledExecutorIds] },
              pausedAt: null,
              revokedAt: null,
            },
            select: {
              id: true,
              inventory: true,
              executorId: true,
              lastSeenAt: true,
              inventoryObservedAt: true,
            },
            orderBy: { createdAt: 'asc' },
            take: MAX_LOCAL_HOSTS + 1,
          }),
          deadlineController.signal,
        )
        if (rawHosts.length > MAX_LOCAL_HOSTS) {
          incomplete = true
        } else if (entitlementComplete.executor_cli) {
          entitlementComplete.local_host = true
        }
        for (const host of rawHosts.slice(0, MAX_LOCAL_HOSTS)) {
          const parsed = ObservedLocalModelSchema.array().safeParse(host.inventory)
          if (!parsed.success) continue
          const sourceId = `local-host:${host.id}`
          entitledSourceIds.add(sourceId)
          const online = Boolean(
            host.lastSeenAt && host.lastSeenAt > freshAfter
            && host.inventoryObservedAt && host.inventoryObservedAt > freshAfter,
          )
          if (online) onlineSourceIds.add(sourceId)
          const hostLabel = host.executorId ? labelById.get(host.executorId) ?? null : null
          const where = hostLabel ? `Local on ${hostLabel}` : 'Local inference'
          const checkedAt = (host.inventoryObservedAt ?? host.lastSeenAt ?? now).toISOString()
          const modelsMap = new Map<string, DevModelSourceModel>()
          for (const model of parsed.data) {
            if (
              !isExecutorLocalWeightsSource(model)
              || model.cliEngine
              || model.remoteHost !== null
              || model.remoteModel !== null
              || !model.capabilities.includes('text')
            ) {
              continue
            }
            const sanitized = sanitizeSourceModel({
              slug: model.name,
              displayName: model.displayName ?? model.providerModelId ?? model.name,
              vendor: 'local',
              kind: 'live',
              efforts: [],
              where,
            })
            if (sanitized) modelsMap.set(sanitized.slug, sanitized)
          }
          observedSources.set(sourceId, {
            sourceId,
            sourceKind: 'local_host',
            computerId: host.executorId ? `exec:${host.executorId}` : `local:${host.id}`,
            checkedAt,
            models: Object.fromEntries(modelsMap),
          })
        }
      }
    } catch {
      incomplete = true
      entitlementComplete.local_host = false
    }

    // 3. Team-registered T3 Code environments (DB entitlement first, then bounded RPC probes).
    try {
      const rawEnvs = await raceDeadline(
        prisma.devEnvironment.findMany({
          where: { organizationId, teamId, instanceId: { not: null } },
          select: { id: true, instanceId: true, machineId: true },
          orderBy: { id: 'asc' },
          take: MAX_TEAM_ENVIRONMENTS + 1,
        }),
        deadlineController.signal,
      )
      if (rawEnvs.length > MAX_TEAM_ENVIRONMENTS) {
        incomplete = true
      } else {
        entitlementComplete.t3_env = true
      }
      const candidateEnvs = rawEnvs.slice(0, MAX_TEAM_ENVIRONMENTS).filter((env) => Boolean(env.instanceId))

      if (candidateEnvs.length > 0) {
        const instanceIds = candidateEnvs.map((e) => e.instanceId!).filter(Boolean)
        const activeInstances = await raceDeadline(
          prisma.mcpServerInstance.findMany({
            where: {
              id: { in: instanceIds },
              organizationId,
              catalogEntryId: DEV_T3_CATALOG_ID,
              lifecycleState: 'active',
              scopeType: 'user',
            },
            select: { id: true },
          }),
          deadlineController.signal,
        )
        const allowedInstanceIds = new Set(activeInstances.map((i) => i.id))
        const eligibleEnvs = candidateEnvs.filter((e) => e.instanceId && allowedInstanceIds.has(e.instanceId))

        const resolver = createMcpSecretResolver(prisma, encryptionKeyRing)
        await Promise.all(eligibleEnvs.map(async (env) => {
          const sourceId = `t3-env:${env.id}`
          const computerId = env.machineId ? `exec:${env.machineId}` : `env:${env.id}`
          entitledSourceIds.add(sourceId)
          connectedComputerIds.add(computerId)
          if (!env.instanceId || deadlineController.signal.aborted) {
            incomplete = true
            unreachableSourceIds.add(sourceId)
            return
          }
          try {
            const client = await raceDeadline(
              connectT3(
                prisma, resolver, organizationId, env.instanceId, deadlineController.signal, undefined, { readOnly },
              ),
              deadlineController.signal,
            )
            const capabilities = await raceDeadline(client.capabilities(), deadlineController.signal)
            const checkedAt = now.toISOString()
            const modelsMap = new Map<string, DevModelSourceModel>()
            for (const provider of capabilities.providers) {
              if (!provider) continue
              if (provider.constraints.some((c) => FATAL_T3_CONSTRAINTS.has(c))) continue
              for (const model of provider.models) {
                if (!model) continue
                const optionsList = (model.options ?? []).filter((opt): opt is NonNullable<typeof opt> => Boolean(opt))
                const effortOptions = optionsList.filter((opt) => EFFORT_OPTION_KEYS.has(opt.id))
                const effortOption = effortOptions.length === 1 ? effortOptions[0] : undefined
                const rawEfforts = effortOption ? effortOption.values.map(safeRawString) : []
                const modelRecord = model as Record<string, unknown>
                const rawVendor = typeof modelRecord.vendor === 'string' ? modelRecord.vendor : provider.driverKind
                const rawDisplayName = typeof modelRecord.displayName === 'string' ? modelRecord.displayName : model.id
                const advertisedAlias = typeof modelRecord.isAlias === 'boolean'
                  ? modelRecord.isAlias
                  : typeof modelRecord.resolvedModel === 'string' && modelRecord.resolvedModel !== model.id
                    ? true
                    : null
                const sanitized = sanitizeSourceModel({
                  slug: model.id,
                  displayName: rawDisplayName,
                  vendor: inferDevModelVendor(model.id, rawVendor),
                  kind: isAliasModelSlug(model.id, advertisedAlias) ? 'alias' : 'live',
                  efforts: rawEfforts,
                })
                if (sanitized) modelsMap.set(sanitized.slug, sanitized)
              }
            }
            onlineSourceIds.add(sourceId)
            onlineComputerIds.add(computerId)
            observedSources.set(sourceId, {
              sourceId,
              sourceKind: 't3_env',
              computerId,
              checkedAt,
              models: Object.fromEntries(modelsMap),
            })
          } catch {
            incomplete = true
            unreachableSourceIds.add(sourceId)
          }
        }))
      }
    } catch {
      incomplete = true
      entitlementComplete.t3_env = false
    }
  } finally {
    clearTimeout(deadlineTimer)
  }

  return {
    startedAt,
    connectedComputers: connectedComputerIds.size,
    onlineComputers: onlineComputerIds.size,
    incomplete,
    observedSources: Object.fromEntries(observedSources),
    onlineSourceIds,
    entitledSourceIds,
    entitledExecutorIds,
    freshCatalogExecutorIds,
    unreachableSourceIds,
    entitlementComplete,
  }
}
