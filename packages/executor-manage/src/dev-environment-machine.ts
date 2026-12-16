import type { Prisma } from '@prisma/client'
import { executorHeartbeatCutoff } from './executor-liveness.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

type Scope = { organizationId: string; teamId: string }

/** T3 Connect's endpoint must be the one discovered in the pairing owner's signed heartbeat. */
export async function verifiedDevEnvironmentMachine(db: Prisma.TransactionClient,
  scope: Scope, instanceId: string, expectedId?: string, now = new Date()) {
  const instance = await db.mcpServerInstance.findFirst({ where: { id: instanceId, organizationId: scope.organizationId,
    scopeType: 'user', lifecycleState: 'active' }, select: { installedBy: true, scopeId: true, transportConfig: true } })
  if (!instance?.installedBy || instance.installedBy !== instance.scopeId) return null
  const config = instance.transportConfig
  const url = config && typeof config === 'object' && !Array.isArray(config) ? config.url : null
  if (typeof url !== 'string') return null
  const candidates = await db.executor.findMany({ where: { organizationId: scope.organizationId,
    AND: [await executorInSelectedTeamWhere(db, scope)], removedAt: null, scopeKind: 'private',
    pairingOwnerUserId: instance.installedBy, t3ConnectHost: { not: null }, status: { in: ['online', 'draining'] },
    lastSeenAt: { gte: executorHeartbeatCutoff(now) }, t3ConnectObservedAt: { gte: executorHeartbeatCutoff(now) },
  }, select: { id: true, t3ConnectHost: true } })
  const matches = candidates.filter(row => url === `https://${row.t3ConnectHost}/mcp`)
  if (matches.length !== 1 || expectedId && matches[0]?.id !== expectedId) return null
  return matches[0]!.id
}
