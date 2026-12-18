import { channelInTeamWhere } from '@nessie/db'
import { prepareSavedActorAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { matchesActorAuthorityReference, privateAgentHomeKey, sharedAgentDmKey,
  type AuthorizedActionContext } from '@nessie/schemas'
import { crmRecordWatchAgentWhere } from '@nessie/team-admin'
import { ordinaryConversationRefusal } from '@nessie/team-admin/agent-source-conversation'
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
    const receipt = await db.commsCrmWatchDelivery.findFirst({ where: {
      id: input.deliveryId, watchId: input.watchId, eventKey,
      watch: { enabled: true, target: 'agent', agentId, organizationId, teamId, userId,
        authority: { organizationId, teamId, provider: 'deepcrm' }, trigger: { is: {
          id: input.triggerId, type: 'event', eventName: null, workflowInstallationId: null,
          enabled: true, status: 'active', agentId, launchRevision: input.launchRevision,
          deliveries: { some: { id: input.deliveryId, source: 'crm_record_watch', status: 'delivered',
            dedupeKey: eventKey, launchRevision: input.launchRevision } },
        } },
      },
    }, select: { watch: { select: { recordId: true, revision: true, authorizerOrigin: true } } } })
    const watch = receipt?.watch
    return watch && eventKey.startsWith(`${watch.revision}:`) ? watch : null
  }

  // Legacy receipts already carry this exact watch/delivery join and revision
  // in the dedupe key. The destination is a conversation of the user's canonical agent DM.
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
    const room = await tx.channel.findFirst({ where: {
      id: channelId, AND: [channelInTeamWhere(teamId, userId)], dmKey, organizationId, type: 'dm', visibility: 'private',
      systemChannelType: null, deletedAt: null, archivedAt: null, members: { some: { userId }, every: { userId } },
      agentBindings: { some: { agentId }, every: { agentId } },
    }, select: { id: true } })
    if (!room) return 'cancelled'
    // The watch reports into its own conversation of the canonical DM (D5),
    // or into General before that existed; either may be where a move left it.
    const refusal = await ordinaryConversationRefusal(tx, { agentId, channelId: room.id }, threadId)
    return refusal === null || refusal === 'general' ? 'admitted' : 'cancelled'
  })
}
