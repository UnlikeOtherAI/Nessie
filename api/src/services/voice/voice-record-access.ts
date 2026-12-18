import type { PrismaClient, VoiceSession } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { canPostInTicketWorkThread, findTicketWorkThread } from '@nessie/team-admin'
import { assertCommsActivityPost, ChannelPostForbiddenError } from '../channel-posting-policy.js'
import { findThreadForUser } from '../message-read-state.js'
import { ticketWorkViewerEntitlements } from '../ticket-work-viewer.js'
import { VoiceSessionError } from './voice-session-caps.js'

type VoiceThreadAddress = Pick<VoiceSession, 'organizationId' | 'channelId' | 'threadId' | 'userId'
  | 'uoaSubject' | 'uoaOrganizationId' | 'uoaTeamId'>

export const requireVoiceThreadReadAccess = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, session: VoiceThreadAddress,
) => {
  const missing = () => new VoiceSessionError('VOICE_SESSION_NOT_FOUND', 'Call not found.', 404)
  const identity = actor.actionContext.uoaIdentity
  if (!actor.tenant.teamId || actor.actor.actorType !== 'user' || session.userId !== actor.actor.actorId
    || session.organizationId !== actor.tenant.organizationId
    || (session.uoaSubject && (session.uoaSubject !== identity?.subject
      || session.uoaOrganizationId !== identity?.organizationId
      || session.uoaTeamId !== identity?.teamId))) throw missing()
  const thread = await findThreadForUser(prisma, session.threadId, session.userId, session.organizationId,
    selectedTeamIdOf(actor.tenant), identity, actor.actionContext.uoaTeamRoles, actor)
  if (!thread || thread.channelId !== session.channelId) throw missing()
  const teamId = selectedTeamIdOf(actor.tenant)
  const channel = await prisma.channel.findFirst({ where: { id: session.channelId,
    organizationId: session.organizationId, teamId,
    ...channelInTeamWhere(teamId, teamViewerOf(actor)), archivedAt: null, deletedAt: null },
  select: { id: true, organizationId: true, teamId: true, type: true, adminOnlyPosting: true,
    systemChannelType: true, team: { select: { externalTeamId: true } },
    organization: { select: { externalOrgId: true } } } })
  if (!channel) throw missing()
  return { thread, channel }
}

export const requireVoiceThreadWriteAccess = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, session: VoiceSession, author: 'assistant' | 'user',
) => {
  const { thread, channel } = await requireVoiceThreadReadAccess(prisma, actor, session)
  // Call records are assistant-authored. Admin-only channels accept human composer sends only.
  if (channel.adminOnlyPosting && author === 'assistant') throw new VoiceSessionError('CHANNEL_READ_ONLY', 'Channel is read-only.', 403)
  try {
    await assertCommsActivityPost(prisma, channel, session.userId, actor)
  } catch (error) {
    if (error instanceof ChannelPostForbiddenError) throw new VoiceSessionError('CHANNEL_READ_ONLY', error.message, 403)
    throw error
  }
  const work = await findTicketWorkThread(prisma, session.threadId)
  if (work && !(await canPostInTicketWorkThread(prisma, {
    thread: work, userId: session.userId, isOrganizationAdmin: isAdminActor(actor),
    liveEntitlements: await ticketWorkViewerEntitlements(prisma, actor),
  }))) throw new VoiceSessionError('TICKET_WORK_THREAD_READ_ONLY', 'This ticket conversation is read-only.', 403)
  return thread
}
