import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { resolveOriginalActorEntitlements } from '@nessie/runtime'
import { isAgentVisibleForConversations } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { findThreadForUser } from '../message-read-state.js'
import { VoiceSessionError } from './voice-session-caps.js'

/** Resolve a browser call from the authorized conversation, never an ambient agent. */
export const resolveVoiceAgentTarget = async (
  prisma: PrismaClient,
  input: { actorContext: AuthorizedActionContext; agentId: string; threadId: string },
) => {
  const { actorContext, agentId, threadId } = input
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const thread = await findThreadForUser(prisma, threadId, userId, organizationId, teamId,
    actorContext.actionContext.uoaIdentity, actorContext.actionContext.uoaTeamRoles, actorContext)
  if (!thread || (thread.agentId !== null && thread.agentId !== agentId)) {
    throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  }
  // A General thread has no agent. It is callable only when it belongs to a
  // direct conversation with this one bound agent, never a shared room.
  if (thread.agentId === null && thread.channel.type !== 'dm') {
    throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  }
  const bindings = await prisma.agentBinding.findMany({
    where: { channelId: thread.channelId,
      OR: [{ principalUserId: null }, { principalUserId: userId }] },
    select: { agentId: true },
  })
  if (!bindings.some((binding) => binding.agentId === agentId)
    || (thread.agentId === null && bindings.some((binding) => binding.agentId !== agentId))) {
    throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  }
  if (!await isAgentVisibleForConversations(prisma, {
    agentId, organizationId, teamId, userId, uoaIdentity: actorContext.actionContext.uoaIdentity,
    liveEntitlements: await resolveOriginalActorEntitlements(prisma, actorContext),
  })) {
    throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  }
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null,
      OR: [{ organizationId }, { organizationId: null }] },
    select: { id: true, name: true, voiceName: true, speakingStyle: true,
      systemPrompt: true, agentKind: true, systemManaged: true, visibility: true },
  })
  if (!agent) throw new VoiceSessionError('VOICE_CONVERSATION_NOT_FOUND', 'Conversation not found.', 404)
  return { agent, channel: thread.channel, thread }
}
