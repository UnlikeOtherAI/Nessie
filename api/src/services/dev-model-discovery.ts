import type { PrismaClient } from '@prisma/client'
import { readDevMachines } from '@nessie/executor-manage'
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
  inferDevModelVendor,
  isAliasModelSlug,
  type DevModelLastKnown,
} from '@nessie/schemas/dev-model-preferences'

import { localInferenceHostTeamScope } from './local-inference-team-scope.js'

const EFFORT_OPTION_KEYS = new Set(['effort', 'reasoning_effort', 'reasoningEffort', 'thought_level', 'reasoning'])
const FATAL_T3_CONSTRAINTS = new Set([
  'Provider instance is disabled.',
  'Provider executable is not installed.',
  'Provider is not authenticated.',
  'Provider status is error.',
  'Provider driver is unavailable.',
])
const LOCAL_FRESH_MS = 60_000
const T3_DISCOVERY_TIMEOUT_MS = 4_000

const safeEffortValue = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 64

export type DiscoveredEntry = {
  slug: string
  displayName: string
  vendor: DevModelLastKnown['vendor']
  kind: 'live' | 'alias'
  efforts: string[]
  lastSeenAt: string
  where: string | null
  onlineSources: Set<string>
}

export type DiscoverySnapshot = {
  connectedComputers: number
  onlineComputers: number
  live: Map<string, DiscoveredEntry>
}

const upsertDiscovered = (
  map: Map<string, DiscoveredEntry>,
  entry: Omit<DiscoveredEntry, 'onlineSources'> & { onlineSourceId: string | null },
) => {
  const existing = map.get(entry.slug)
  if (!existing) {
    const onlineSources = new Set<string>()
    if (entry.onlineSourceId) onlineSources.add(entry.onlineSourceId)
    map.set(entry.slug, {
      slug: entry.slug,
      displayName: entry.displayName,
      vendor: entry.vendor,
      kind: entry.kind,
      efforts: [...entry.efforts],
      lastSeenAt: entry.lastSeenAt,
      where: entry.where,
      onlineSources,
    })
    return
  }
  if (entry.onlineSourceId) existing.onlineSources.add(entry.onlineSourceId)
  if (entry.lastSeenAt >= existing.lastSeenAt) {
    existing.lastSeenAt = entry.lastSeenAt
    existing.efforts = [...entry.efforts]
    if (entry.displayName && entry.displayName !== entry.slug) existing.displayName = entry.displayName
    if (entry.where) existing.where = entry.where
  }
}

export const discoverTeamDevModels = async (
  deps: { prisma: PrismaClient; encryptionKeyRing: EncryptionKeyRingInput },
  actor: AuthorizedActionContext,
  teamId: string,
  now = new Date(),
): Promise<DiscoverySnapshot> => {
  const { prisma, encryptionKeyRing } = deps
  const organizationId = actor.tenant.organizationId
  const machines = await readDevMachines(prisma, encryptionKeyRing, actor, now)
  const visibleIds = machines.map((m) => m.id)
  const onlineMachineIds = new Set(machines.filter((m) => m.status === 'online').map((m) => m.id))
  const labelById = new Map(machines.map((m) => [m.id, m.label]))
  const live = new Map<string, DiscoveredEntry>()

  // 1. Native coding CLI catalogs reported on reachable computers (Executor.localMcp).
  if (visibleIds.length > 0) {
    const executors = await prisma.executor.findMany({
      where: { id: { in: visibleIds }, organizationId, removedAt: null },
      select: { id: true, status: true, lastSeenAt: true, localMcp: true },
    })
    for (const executor of executors) {
      const report = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp)
      const bridge = report.data?.find(
        (entry) => entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && entry.available,
      )
      const catalog = ExecutorCodingModelCatalogSchema.safeParse(bridge?.codingModelCatalog).data
      if (!catalog) continue
      const isOnline = onlineMachineIds.has(executor.id)
      const seenAt = catalog.checkedAt || (executor.lastSeenAt ?? now).toISOString()
      for (const providerKey of ['claude', 'codex'] as const) {
        const provider = catalog.providers[providerKey]
        if (!provider || provider.status !== 'listed') continue
        for (const model of provider.models) {
          if (model.selectable === false) continue
          const efforts = (model.efforts ?? [])
            .filter((item) => item.selectable !== false)
            .map((item) => item.level)
          upsertDiscovered(live, {
            slug: model.id,
            displayName: model.displayName || model.id,
            vendor: inferDevModelVendor(model.id, providerKey),
            kind: isAliasModelSlug(model.id) ? 'alias' : 'live',
            efforts,
            lastSeenAt: seenAt,
            where: null,
            onlineSourceId: isOnline ? `exec:${executor.id}` : null,
          })
        }
      }
    }
  }

  // 2. Registered T3 Code environments for the selected team.
  const environments = await prisma.devEnvironment.findMany({
    where: { organizationId, teamId, instanceId: { not: null } },
    select: { id: true, instanceId: true, machineId: true },
    orderBy: { id: 'asc' },
    take: 20,
  })
  if (environments.length > 0) {
    const resolver = createMcpSecretResolver(prisma, encryptionKeyRing)
    await Promise.all(environments.map(async (env) => {
      if (!env.instanceId) return
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), T3_DISCOVERY_TIMEOUT_MS)
      try {
        const client = await readDevT3Connection(prisma, resolver, organizationId, env.instanceId, controller.signal)
        const capabilities = await client.capabilities()
        const seenAt = now.toISOString()
        const sourceId = env.machineId ? `exec:${env.machineId}` : `env:${env.id}`
        for (const provider of capabilities.providers) {
          if (!provider) continue
          if (provider.constraints.some((c) => FATAL_T3_CONSTRAINTS.has(c))) continue
          for (const model of provider.models) {
            if (!model) continue
            const options = (model.options ?? []).filter((opt): opt is NonNullable<typeof opt> => Boolean(opt))
            const effortOptions = options.filter((opt) => EFFORT_OPTION_KEYS.has(opt.id))
            const effortOption = effortOptions.length === 1 ? effortOptions[0] : undefined
            const efforts = effortOption
              ? [...new Set(effortOption.values.filter(safeEffortValue).map((v) => v.trim()))]
              : []
            upsertDiscovered(live, {
              slug: model.id,
              displayName: model.id,
              vendor: inferDevModelVendor(model.id, provider.driverKind),
              kind: isAliasModelSlug(model.id) ? 'alias' : 'live',
              efforts,
              lastSeenAt: seenAt,
              where: null,
              onlineSourceId: sourceId,
            })
          }
        }
      } catch {
        // Offline or unreachable T3 hosts must never block the preferences surface.
      } finally {
        clearTimeout(timer)
      }
    }))
  }

  // 3. Team-scoped local inference hosts (Strata / Ollama local weights).
  const freshAfter = new Date(now.getTime() - LOCAL_FRESH_MS)
  const localHosts = await prisma.localInferenceHost.findMany({
    where: {
      AND: [await localInferenceHostTeamScope(prisma, organizationId, teamId)],
      organizationId,
      pausedAt: null,
      revokedAt: null,
    },
    select: {
      id: true,
      inventory: true,
      executorId: true,
      transport: true,
      lastSeenAt: true,
      inventoryObservedAt: true,
    },
    orderBy: { createdAt: 'asc' },
    take: 50,
  })
  for (const host of localHosts) {
    const parsed = ObservedLocalModelSchema.array().safeParse(host.inventory)
    if (!parsed.success) continue
    const online = Boolean(
      host.lastSeenAt && host.lastSeenAt > freshAfter
      && host.inventoryObservedAt && host.inventoryObservedAt > freshAfter,
    )
    const hostLabel = host.executorId ? labelById.get(host.executorId) ?? null : null
    const where = hostLabel ? `Local on ${hostLabel}` : host.transport === 'desktop' ? 'Nessie Desktop' : 'Local inference'
    const seenAt = (host.inventoryObservedAt ?? host.lastSeenAt ?? now).toISOString()
    for (const model of parsed.data) {
      if (!isExecutorLocalWeightsSource(model) || model.cliEngine || model.remoteHost !== null
        || model.remoteModel !== null || !model.capabilities.includes('text')) continue
      upsertDiscovered(live, {
        slug: model.name,
        displayName: model.displayName ?? model.providerModelId ?? model.name,
        vendor: 'local',
        kind: 'live',
        efforts: [],
        lastSeenAt: seenAt,
        where,
        onlineSourceId: online ? (host.executorId ? `exec:${host.executorId}` : `local:${host.id}`) : null,
      })
    }
  }

  return {
    connectedComputers: machines.length,
    onlineComputers: onlineMachineIds.size,
    live,
  }
}
