import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorInSelectedTeamWhere } from '../../executor-team-scope.js'
import { executorHeartbeatCutoff } from '../../executor-liveness.js'
import { requireT3EnvironmentHuman, type T3EnvironmentDb } from '../authorization/human.js'
import { t3EnvironmentNotFound } from '../authorization/errors.js'
import { t3EnvironmentEndpoint } from './public-url.js'

export const t3EnvironmentSelect = {
  executorId: true, environmentId: true, routeKey: true, sourceConflict: true,
  executor: { select: { label: true, status: true, lastSeenAt: true,
    pairingOwnerUserId: true, authorizationRevision: true, activeConnectionEpoch: true } },
  roots: { select: { physicalRootKey: true, availability: true, captureGeneration: true,
    catalogCompleteGeneration: true, legacyHydratedGeneration: true } },
} satisfies Prisma.ExecutorT3EnvironmentSelect

export type T3EnvironmentRow = Prisma.ExecutorT3EnvironmentGetPayload<{ select: typeof t3EnvironmentSelect }>
export type T3EnvironmentAvailability = 'offline' | 'source_conflict' | 'source_unavailable'
  | 'capture_incomplete' | 'transport_unbound'

export const t3EnvironmentAvailability = (row: T3EnvironmentRow, now: Date): T3EnvironmentAvailability => {
  if (row.sourceConflict || row.roots.length > 1) return 'source_conflict'
  if (row.executor.status !== 'online' || !row.executor.lastSeenAt
    || row.executor.lastSeenAt <= executorHeartbeatCutoff(now)) return 'offline'
  const root = row.roots[0]
  if (!root || root.availability !== 'available') return 'source_unavailable'
  if (!root.captureGeneration || root.catalogCompleteGeneration !== root.captureGeneration
    || root.legacyHydratedGeneration !== root.captureGeneration) return 'capture_incomplete'
  // Capture completion is not signed runtime custody or a bound broker transport.
  return 'transport_unbound'
}

export const t3EnvironmentOwnerWhere = async (
  prisma: T3EnvironmentDb, human: AuthorizedActionContext,
): Promise<Prisma.ExecutorWhereInput> => ({
  AND: [await executorInSelectedTeamWhere(prisma, human.tenant)],
  organizationId: human.tenant.organizationId, scopeKind: 'private', removedAt: null,
  status: { not: 'revoked' }, pairingOwnerUserId: human.actor.actorId,
  privateAssignments: { some: { principalKind: 'user', userId: human.actor.actorId, role: 'admin' } },
})

const environmentView = (row: T3EnvironmentRow, publicOrigin: string, now: Date) => ({
  executorId: row.executorId, environmentId: row.environmentId, routeKey: row.routeKey,
  label: row.executor.label, endpoint: t3EnvironmentEndpoint(publicOrigin, row.routeKey),
  availability: t3EnvironmentAvailability(row, now),
  // These are admission/discovery facts; no executable capability is advertised.
  connectable: false as const,
  admission: 'source_grant_unbound' as const,
})

/** Full environments are owner-only. A shared session is discovered through the canonical session index. */
export const listT3Environments = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, publicOrigin: string, now = new Date(),
) => {
  const human = await requireT3EnvironmentHuman(prisma, actor)
  const rows = await prisma.executorT3Environment.findMany({
    where: { executor: await t3EnvironmentOwnerWhere(prisma, human) },
    select: t3EnvironmentSelect, orderBy: [{ createdAt: 'asc' }, { routeKey: 'asc' }],
  })
  // Reconsume after the query; do not disclose an asynchronously loaded row after revocation.
  await requireT3EnvironmentHuman(prisma, human)
  return { environments: rows.map(row => environmentView(row, publicOrigin, now)) }
}

export const readT3Environment = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, publicOrigin: string, routeKey: string, now = new Date(),
) => {
  const human = await requireT3EnvironmentHuman(prisma, actor)
  const row = await prisma.executorT3Environment.findFirst({
    where: { routeKey, executor: await t3EnvironmentOwnerWhere(prisma, human) }, select: t3EnvironmentSelect,
  })
  if (!row) return t3EnvironmentNotFound()
  await requireT3EnvironmentHuman(prisma, human)
  return environmentView(row, publicOrigin, now)
}
