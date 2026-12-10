import { isDeepStrictEqual } from 'node:util'
import type { PrismaClient } from '@prisma/client'
import { canReadAgentMailbox, createUoaHumanAdmission, prepareActorHumanAuthority,
  resolveCommsActivityRoomAccess, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, HumanAuthorizationOriginSchema, isAdminRole } from '@nessie/schemas'
import { checkPolicy, isAgentTriggerAccessibleToActor } from '@nessie/team-admin'

import { HumanAuthorityDeferredError } from '../human-authority.js'

/** Recheck the click separately. Its human context never enters the agent's execution job. */
export const manualInvokerIsCurrent = async (prisma: PrismaClient, receipt: unknown, target: {
  agentId: string; triggerId: string; channelId: string; organizationId: string; teamId?: string
  authorizerOrigin: unknown
}, admission: HumanAuthorityAdmission = createUoaHumanAdmission(prisma)): Promise<boolean> => {
  if (!receipt || typeof receipt !== 'object' || !('invokerOrigin' in receipt)
    || !('agentId' in receipt) || receipt.agentId !== target.agentId
    || !('authorizerOrigin' in receipt) || !HumanAuthorizationOriginSchema.safeParse(receipt.authorizerOrigin).success
    || !isDeepStrictEqual(receipt.authorizerOrigin, target.authorizerOrigin)) return false
  const parsed = HumanAuthorizationOriginSchema.safeParse(receipt.invokerOrigin)
  if (!parsed.success) return false
  const { organizationId, teamId, projectId, userId, uoaIdentity } = parsed.data
  if (organizationId !== target.organizationId || teamId !== target.teamId) return false
  const original = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, projectId, teamId },
    actionContext: { requestId: target.triggerId, uoaIdentity },
  })
  const prepared = await prepareActorHumanAuthority(admission, original, { fresh: true })
  if (prepared.decision.status === 'unavailable') throw new HumanAuthorityDeferredError('unavailable')
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) return false
  const current = prepared.decision.entitlements
  const role = current.kind === 'uoa' ? current.organizationRole : (await prisma.organizationMember.findFirst({
    where: { organizationId, userId, deactivatedAt: null }, select: { role: true },
  }))?.role
  if (!role || (current.kind === 'local' && !await prisma.teamMember.count({ where: { teamId, userId } }))) return false
  const actor = prepared.actorContext
  actor.actor = { ...actor.actor, roles: [role] }
  if (current.kind === 'uoa') actor.actionContext.uoaTeamRoles = { ...current.teamRoles }
  if (!isAdminRole(role)) {
    const channelId = target.channelId
    const member = await prisma.channelMember.findFirst({ where: { userId, channelId },
      select: { channel: { select: { systemChannelType: true } } } })
    if (!member) return false
    if (member.channel.systemChannelType === 'agent_email') {
      const mailbox = await prisma.agentMailbox.findUnique({ where: { channelId }, select: { id: true } })
      if (!mailbox || !await canReadAgentMailbox(prisma, { organizationId, teamId, userId, uoaIdentity,
        mailboxId: mailbox.id }, { actorContext: actor })) return false
    }
    if (member.channel.systemChannelType === 'client_channel' && !await resolveCommsActivityRoomAccess(prisma,
      { channelId, organizationId, teamId, userId, uoaIdentity }, async () => current)) return false
  }
  return await isAgentTriggerAccessibleToActor(prisma, actor, { agentId: target.agentId, id: target.triggerId })
    && (await checkPolicy(prisma, actor, 'agent', 'invoke', { agentId: target.agentId })).allowed
}
