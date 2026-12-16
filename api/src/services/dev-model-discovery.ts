import type { PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere, executorTakesWork } from '@nessie/executor-manage'
import { createMcpSecretResolver, readDevT3Connection } from '@nessie/mcp-manage'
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
  inferDevModelVendor,
  isAliasModelSlug,
  sortEffortTokens,
  truncateCodePoints,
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

const sanitizeSourceModel = (input: {
  slug: string
  displayName: string
  vendor: DevModelVendor
  kind: 'live' | 'alias'
  efforts: readonly string[]
  where?: string | null
}): DevModelSourceModel | null => {
  const slug = cleanDevModelPreferenceText(input.slug)
  if (!slug || [...slug].length > 120) return null
  const cleanedName = truncateCodePoints(cleanDevModelPreferenceText(input.displayName) || slug, 160)
  const cleanedWhere = input.where ? truncateCodePoints(cleanDevModelPreferenceText(input.where), 160) : null
  return {
    slug,
    displayName: cleanedName,
    vendor: input.vendor,
    kind: input.kind,
    efforts: sortEffortTokens(input.efforts),
    ...(cleanedWhere ? { where: cleanedWhere } : {}),
  }
}

export type DiscoverySnapshot = {
  connectedComputers: number
  onlineComputers: number
  incomplete: boolean
  observedSources: Record<string, DevModelDiscoverySource>
  onlineSourceIds: Set<string>
  activeSourceIds: Set<string>
  unreachableSourceIds: Set<string>
}

const raceDeadline = <T>(promise: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) return Promise.reject(new Error('DISCOVERY_DEADLINE_EXCEEDED'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('DISCOVERY_DEADLINE_EXCEEDED'))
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
  options: { deadlineMs?: number } = {},
): Promise<DiscoverySnapshot> => {
  const { prisma, encryptionKeyRing } = deps
  const organizationId = actor.tenant.organizationId
  const deadlineMs = options.deadlineMs ?? DISCOVERY_DEADLINE_MS
  const deadlineController = new AbortController()
  const deadlineTimer = setTimeout(() => deadlineController.abort(), deadlineMs)

  const observedSources: Record<string, DevModelDiscoverySource> = {}
  const onlineSourceIds = new Set<string>()
  const activeSourceIds = new Set<string>()
  const unreachableSourceIds = new Set<string>()
  let incomplete = false
  let connectedComputers = 0
  let onlineComputers = 0

  try {
    // 1. Strictly team-shared, non-revoked executors in the selected team.
    // Personal (`scopeKind: 'private'`) computers are never persisted into the shared team catalogue.
    const teamScope = await executorInSelectedTeamWhere(prisma, { organizationId, teamId })
    const rawExecutors = await prisma.executor.findMany({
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
    })
    if (rawExecutors.length > MAX_TEAM_EXECUTORS) incomplete = true
    const executors = rawExecutors.slice(0, MAX_TEAM_EXECUTORS)
    connectedComputers = executors.length
    const teamExecutorIds = new Set(executors.map((e) => e.id))
    const labelById = new Map(executors.map((e) => [e.id, e.label]))
    const onlineExecutorIds = new Set(
      executors.filter((e) => executorTakesWork(e, now)).map((e) => e.id),
    )
    onlineComputers = onlineExecutorIds.size

    for (const executor of executors) {
      const report = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp)
      const bridge = report.data?.find(
        (entry) => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && entry.available,
      )
      const catalog = ExecutorCodingModelCatalogSchema.safeParse(bridge?.codingModelCatalog).data
      if (!catalog) continue
      const isOnline = onlineExecutorIds.has(executor.id)
      const checkedAt = catalog.checkedAt || (executor.lastSeenAt ?? now).toISOString()
      for (const providerKey of ['claude', 'codex'] as const) {
        const provider = catalog.providers[providerKey]
        if (!provider || provider.status !== 'listed') continue
        const sourceId = `exec-cli:${executor.id}:${providerKey}`
        activeSourceIds.add(sourceId)
        if (isOnline) onlineSourceIds.add(sourceId)
        const models: Record<string, DevModelSourceModel> = {}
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
          if (sanitized) models[sanitized.slug] = sanitized
        }
        observedSources[sourceId] = {
          sourceId,
          sourceKind: 'executor_cli',
          computerId: `exec:${executor.id}`,
          checkedAt,
          models,
        }
      }
    }

    // 2. Team-entitled T3 Code environments (non-personal instances & team-shared machines only).
    const rawEnvs = await prisma.devEnvironment.findMany({
      where: { organizationId, teamId, instanceId: { not: null } },
      select: { id: true, instanceId: true, machineId: true },
      orderBy: { id: 'asc' },
      take: MAX_TEAM_ENVIRONMENTS + 1,
    })
    if (rawEnvs.length > MAX_TEAM_ENVIRONMENTS) incomplete = true
    const candidateEnvs = rawEnvs
      .slice(0, MAX_TEAM_ENVIRONMENTS)
      .filter((env) => Boolean(env.instanceId) && (!env.machineId || teamExecutorIds.has(env.machineId)))

    if (candidateEnvs.length > 0) {
      const instanceIds = candidateEnvs.map((e) => e.instanceId!).filter(Boolean)
      const sharedInstances = await prisma.mcpServerInstance.findMany({
        where: {
          id: { in: instanceIds },
          organizationId,
          lifecycleState: 'active',
          scopeType: { not: 'user' },
        },
        select: { id: true },
      })
      const allowedInstanceIds = new Set(sharedInstances.map((i) => i.id))
      const eligibleEnvs = candidateEnvs.filter((e) => e.instanceId && allowedInstanceIds.has(e.instanceId))

      const resolver = createMcpSecretResolver(prisma, encryptionKeyRing)
      await Promise.all(eligibleEnvs.map(async (env) => {
        const sourceId = `t3-env:${env.id}`
        activeSourceIds.add(sourceId)
        if (!env.instanceId || deadlineController.signal.aborted) {
          incomplete = true
          unreachableSourceIds.add(sourceId)
          return
        }
        try {
          const client = await raceDeadline(
            readDevT3Connection(prisma, resolver, organizationId, env.instanceId, deadlineController.signal),
            deadlineController.signal,
          )
          const capabilities = await raceDeadline(client.capabilities(), deadlineController.signal)
          const checkedAt = now.toISOString()
          const computerId = env.machineId ? `exec:${env.machineId}` : `env:${env.id}`
          const models: Record<string, DevModelSourceModel> = {}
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
              if (sanitized) models[sanitized.slug] = sanitized
            }
          }
          onlineSourceIds.add(sourceId)
          observedSources[sourceId] = {
            sourceId,
            sourceKind: 't3_env',
            computerId,
            checkedAt,
            models,
          }
        } catch {
          incomplete = true
          unreachableSourceIds.add(sourceId)
        }
      }))
    }

    // 3. Team-shared local inference hosts only (strictly bound to team-shared executors; never org-wide desktop).
    if (teamExecutorIds.size > 0) {
      const freshAfter = new Date(now.getTime() - LOCAL_FRESH_MS)
      const rawHosts = await prisma.localInferenceHost.findMany({
        where: {
          organizationId,
          executorId: { in: [...teamExecutorIds] },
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
      })
      if (rawHosts.length > MAX_LOCAL_HOSTS) incomplete = true
      for (const host of rawHosts.slice(0, MAX_LOCAL_HOSTS)) {
        const parsed = ObservedLocalModelSchema.array().safeParse(host.inventory)
        if (!parsed.success) continue
        const sourceId = `local-host:${host.id}`
        activeSourceIds.add(sourceId)
        const online = Boolean(
          host.lastSeenAt && host.lastSeenAt > freshAfter
          && host.inventoryObservedAt && host.inventoryObservedAt > freshAfter,
        )
        if (online) onlineSourceIds.add(sourceId)
        const hostLabel = host.executorId ? labelById.get(host.executorId) ?? null : null
        const where = hostLabel ? `Local on ${hostLabel}` : 'Local inference'
        const checkedAt = (host.inventoryObservedAt ?? host.lastSeenAt ?? now).toISOString()
        const models: Record<string, DevModelSourceModel> = {}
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
          if (sanitized) models[sanitized.slug] = sanitized
        }
        observedSources[sourceId] = {
          sourceId,
          sourceKind: 'local_host',
          computerId: host.executorId ? `exec:${host.executorId}` : `local:${host.id}`,
          checkedAt,
          models,
        }
      }
    }
  } finally {
    clearTimeout(deadlineTimer)
  }

  return {
    connectedComputers,
    onlineComputers,
    incomplete,
    observedSources,
    onlineSourceIds,
    activeSourceIds,
    unreachableSourceIds,
  }
}
