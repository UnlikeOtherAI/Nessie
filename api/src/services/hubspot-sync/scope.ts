import { freshTeamAuthority, readCurrentTeamDescriptor } from '@nessie/runtime'
import { TeamScopeError } from '@nessie/db'
import { Prisma, type PrismaClient, type HubspotSyncConnection, type HubspotSyncRun } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  HubSpotSyncRunSchema,
  type AuthorizedActionContext,
  type AuditAction,
  type HubSpotSyncRun,
} from '@nessie/schemas'

import { visibleCommsTeamIds } from '../comms/access.js'
import { HubSpotSyncError } from './protocol.js'

export type SyncScope = {
  actor: AuthorizedActionContext
  team: {
    id: string
    name: string
    projectId: null
    externalOrgId: string | null
    externalTeamId: string | null
  }
  connection: HubspotSyncConnection | null
}
export const resolveSyncScope = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  teamId: string,
  configure = true,
): Promise<SyncScope> => {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId)
    throw new HubSpotSyncError('HUMAN_REQUIRED', 403)
  const visible = await visibleCommsTeamIds(prisma, actor)
  if (!visible.includes(teamId)) throw new HubSpotSyncError('SYNC_TEAM_NOT_FOUND', 404)
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== actor.tenant.organizationId || original.scope.teamId !== teamId
    || original.scope.principalKind !== 'user' || original.scope.principalId !== actor.actor.actorId) {
    throw new TeamScopeError()
  }
  const team = { ...await readCurrentTeamDescriptor(), projectId: null }
  if (configure && !['owner', 'admin'].includes(original.organizationRole ?? '')
    && !['owner', 'admin'].includes(original.teamRole ?? ''))
    throw new HubSpotSyncError('SYNC_SETUP_FORBIDDEN', 403)
  const connection = await prisma.hubspotSyncConnection.findUnique({
    where: { organizationId_teamId: { organizationId: actor.tenant.organizationId, teamId } },
  })
  await original.refresh()
  return { actor, team, connection }
}
export const connected = (scope: SyncScope): HubspotSyncConnection => {
  if (!scope.connection?.connected) throw new HubSpotSyncError('HUBSPOT_CONNECTION_REQUIRED')
  if (!scope.team.externalOrgId || !scope.team.externalTeamId) throw new HubSpotSyncError('UOA_TEAM_REQUIRED')
  return scope.connection
}
export const withSyncLock = async <T>(
  prisma: PrismaClient,
  scope: SyncScope,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> =>
  prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`hubspot-sync:${scope.actor.tenant.organizationId}:${scope.team.id}`}, 0))`,
      )
      const original = await freshTeamAuthority()
      if (original.scope.organizationId !== scope.actor.tenant.organizationId
        || original.scope.teamId !== scope.team.id) {
        throw new TeamScopeError()
      }
      const result = await work(tx)
      await original.refresh()
      return result
    },
    { timeout: 10_000 },
  )
export const auditSync = (
  tx: Prisma.TransactionClient,
  scope: SyncScope,
  action: AuditAction,
  resourceId: string,
  metadata: Prisma.InputJsonObject,
): Promise<unknown> =>
  writeAuditEntryInTransaction(tx, {
    organizationId: scope.actor.tenant.organizationId,
    teamId: scope.team.id,
    projectId: scope.team.projectId,
    actorType: 'user',
    actorId: scope.actor.actor.actorId,
    action,
    resourceType: 'hubspot_sync',
    resourceId,
    outcome: 'success',
    requestId: scope.actor.actionContext.requestId,
    metadata,
  })
export const runDto = async (
  prisma: PrismaClient,
  run: HubspotSyncRun,
  viewerId: string,
): Promise<HubSpotSyncRun> => {
  const [total, needsReview] = await Promise.all([
    prisma.hubspotSyncItem.count({ where: { runId: run.id } }),
    prisma.hubspotSyncItem.count({
      where: { runId: run.id, state: { in: ['review', 'stale', 'unknown', 'failed'] } },
    }),
  ])
  return HubSpotSyncRunSchema.parse({
    id: run.id,
    state: run.state,
    scanned: run.scanned,
    done: run.done,
    total,
    needsReview,
    errorCode: run.errorCode,
    ownedByViewer: run.requesterUserId === viewerId,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
  })
}
