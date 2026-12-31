import type { Prisma } from '@prisma/client'
import { executorHeartbeatCutoff } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

type Scope = { organizationId: string; teamId: string }

/** T3 Connect's endpoint must be the one discovered in the pairing owner's signed heartbeat. */
export async function verifiedDevEnvironmentMachine(db: Prisma.TransactionClient,
  scope: Scope, instanceId: string, expectedId?: string, now = new Date(),
  options?: { requireLive?: boolean }) {
  const map = await verifiedDevEnvironmentMachines(db, scope, [{ instanceId, expectedId }], now, options)
  return map.get(instanceId) ?? null
}

/** Batched verification of T3 Connect endpoints across multiple registrations in one team scope. */
export async function verifiedDevEnvironmentMachines(
  db: Prisma.TransactionClient,
  scope: Scope,
  items: ReadonlyArray<{ instanceId: string; expectedId?: string }>,
  now = new Date(),
  options?: { requireLive?: boolean },
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>()
  if (!items.length) return result
  const uniqueIds = [...new Set(items.map(item => item.instanceId))]
  const [instances, teamWhere] = await Promise.all([
    db.mcpServerInstance.findMany({
      where: { id: { in: uniqueIds }, organizationId: scope.organizationId, scopeType: 'user', lifecycleState: 'active' },
      select: { id: true, installedBy: true, scopeId: true, transportConfig: true },
    }),
    executorInSelectedTeamWhere(db, scope),
  ])
  const validInstances = new Map<string, { ownerId: string; url: string }>()
  for (const instance of instances) {
    if (!instance.installedBy || instance.installedBy !== instance.scopeId) continue
    const config = instance.transportConfig
    const url = config && typeof config === 'object' && !Array.isArray(config) ? config.url : null
    if (typeof url === 'string') validInstances.set(instance.id, { ownerId: instance.installedBy, url })
  }
  const ownerIds = [...new Set([...validInstances.values()].map(v => v.ownerId))]
  if (!ownerIds.length) {
    for (const item of items) result.set(item.instanceId, null)
    return result
  }
  const requireLive = options?.requireLive ?? true
  const cutoff = executorHeartbeatCutoff(now)
  const candidates = await db.executor.findMany({
    where: {
      organizationId: scope.organizationId,
      AND: [teamWhere],
      removedAt: null,
      scopeKind: 'private',
      pairingOwnerUserId: { in: ownerIds },
      ...(requireLive ? {
        t3ConnectHost: { not: null },
        status: { in: ['online', 'draining'] },
        lastSeenAt: { gte: cutoff },
        t3ConnectObservedAt: { gte: cutoff },
      } : {}),
    },
    select: { id: true, pairingOwnerUserId: true, t3ConnectHost: true },
  })
  const byOwnerAndUrl = new Map<string, string[]>()
  const byId = new Map<string, { id: string; pairingOwnerUserId: string | null; t3ConnectHost: string | null }>()
  for (const row of candidates) {
    byId.set(row.id, row)
    if (!row.pairingOwnerUserId || !row.t3ConnectHost) continue
    const key = `${row.pairingOwnerUserId}|https://${row.t3ConnectHost}/mcp`
    const list = byOwnerAndUrl.get(key) ?? []
    list.push(row.id)
    byOwnerAndUrl.set(key, list)
  }
  for (const item of items) {
    const info = validInstances.get(item.instanceId)
    if (!info) { result.set(item.instanceId, null); continue }
    const matches = byOwnerAndUrl.get(`${info.ownerId}|${info.url}`) ?? []
    if (!requireLive && item.expectedId) {
      const exact = byId.get(item.expectedId)
      if (exact && exact.pairingOwnerUserId === info.ownerId && exact.t3ConnectHost === null && matches.length === 0) {
        result.set(item.instanceId, exact.id)
        continue
      }
    }
    if (matches.length !== 1 || (item.expectedId && matches[0] !== item.expectedId)) {
      result.set(item.instanceId, null)
    } else {
      result.set(item.instanceId, matches[0]!)
    }
  }
  return result
}
