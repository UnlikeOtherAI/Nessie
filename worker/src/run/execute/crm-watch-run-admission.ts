import { channelInTeamWhere, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { matchesActorAuthorityReference, privateAgentHomeKey, sharedAgentDmKey,
  type AuthorizedActionContext } from '@nessie/schemas'
import { crmRecordWatchAgentWhere } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'

import { buildAgentActorContext } from '../../control/agent-run-start.js'

export const revalidateCrmWatchRun = async (prisma: PrismaClient, input: {
  actor: AuthorizedActionContext; agentId: string; organizationId: string; channelId: string; threadId: string;
  watchId: string; triggerId: string; deliveryId: string; eventKey: string; launchRevision: string;
}, humanAuthority?: HumanAuthorityAdmission): Promise<'admitted' | 'cancelled'> => {
  const { actor, agentId, organizationId, channelId, threadId, eventKey } = input
  const teamId = actor.tenant.teamId
  const userId = actor.actionContext.effectiveUserId
  if (!teamId || !userId || actor.actionContext.purpose !== 'crm_record_watch') return 'cancelled'

  const readWatch = async (db: PrismaClient | Prisma.TransactionClient) => {
    const receipt = await db.operationReceipt.findFirst({ where: {
      id: input.deliveryId,
      scopeKind: OPERATION_RECEIPT_SCOPE.CRM_WATCH_DELIVERY,
      scopeId: input.watchId,
      operationKey: eventKey,
    }, select: { id: true } })
    if (!receipt) return null
    const watch = await db.commsCrmRecordWatch.findFirst({ where: {
      id: input.watchId, enabled: true, target: 'agent', agentId, organizationId, teamId, userId,
      authority: { organizationId, teamId, provider: 'deepcrm' }, trigger: { is: {
        id: input.triggerId, type: 'event', eventName: null, workflowInstallationId: null,
        enabled: true, status: 'active', agentId, launchRevision: input.launchRevision,
        deliveries: { some: { id: input.deliveryId, source: 'crm_record_watch', status: 'delivered',
          dedupeKey: eventKey, launchRevision: input.launchRevision } },
      } },
    }, select: { recordId: true, revision: true, authorizerOrigin: true } })
    return watch && eventKey.startsWith(`${watch.revision}:`) ? watch : null
  }

  // Legacy receipts already carry this exact watch/delivery join and revision
  // in the dedupe key. The destination is the user's canonical agent DM.
  const watch = await readWatch(prisma)
  if (!watch) return 'cancelled'
  const authority = await prepareSavedActorAuthority(prisma,
    { organizationId, teamId, userId, origin: watch.authorizerOrigin }, humanAuthority, undefined, { fresh: true })
  const original = authority.actorContext
  if (!original || authority.decision.status !== 'allowed') return 'cancelled'
  const expected = buildAgentActorContext({ agentId, channelId, threadId, organizationId, teamId,
    effectiveUserId: userId, source: 'crm_record_watch', uoaIdentity: original.actionContext.uoaIdentity,
    authorizerOrigin: original.actionContext.authorizerOrigin })
  if (!matchesActorAuthorityReference(expected, actor)) return 'cancelled'

  return prisma.$transaction(async tx => {
    // Serialize the final check with watch edits and feed delivery.
    const key = `crm-watch:${userId}:${watch.recordId}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
    const current = await readWatch(tx)
    if (!current || (await authority.consume(tx, current.authorizerOrigin)).status !== 'allowed') return 'cancelled'
    const agent = await tx.agent.findFirst({ where: {
      id: agentId, ...crmRecordWatchAgentWhere(organizationId, teamId, userId), systemManaged: false, systemSlug: null,
    }, select: { ownerUserId: true, visibility: true } })
    if (!agent || (agent.visibility === 'private' && agent.ownerUserId !== userId)) return 'cancelled'
    const dmKey = agent.visibility === 'private' ? privateAgentHomeKey({ agentId, organizationId, ownerUserId: userId })
      : sharedAgentDmKey({ agentId, organizationId, teamId, userId })
    const thread = await tx.thread.findFirst({ where: { channelId, agentId: null, channel: {
      ...channelInTeamWhere(teamId), dmKey, organizationId, type: 'dm', visibility: 'private', systemChannelType: null,
      deletedAt: null, archivedAt: null, members: { some: { userId }, every: { userId } },
      agentBindings: { some: { agentId }, every: { agentId } },
    } }, orderBy: { createdAt: 'asc' }, select: { id: true } })
    return thread?.id === threadId ? 'admitted' : 'cancelled'
  })
}
