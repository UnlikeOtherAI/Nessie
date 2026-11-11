import type { VoiceSession } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { detectSecrets, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { ChannelPostForbiddenError } from '../channel-posting-policy.js'
import { createThreadMessage, messageEmbeddingForSender } from '../message-create.js'
import { deliverCreatedMessage, type DeliverCreatedMessageInput,
  type MessageDeliveryDeps } from '../message-delivery.js'
import { listThreadMessages } from '../message-read-model.js'
import { findThreadForUser } from '../message-read-state.js'
import type { UoaIdentityDirectory } from '../uoa-identity-directory.js'
import { VoiceSessionError } from './voice-session.js'

export type VoiceHandoffDeps = MessageDeliveryDeps & {
  sharedModelClient: Parameters<typeof messageEmbeddingForSender>[0]
  identityDirectory: UoaIdentityDirectory
}

export type VoiceHandoff = { messageId: string; rootMessageId: string; replayed: boolean }

/**
 * Hands a spoken request to the agent's own longer-running self.
 *
 * Posts an ordinary message as the person, through the same
 * `createThreadMessage` + `deliverCreatedMessage` path the composer uses, into
 * the call's own thread and never one the caller names. Nothing here adds
 * authority: approvals, policy and disclosure apply unchanged. The provider's
 * tool-call id is the idempotency key, so a retried call is one message and one
 * run. `rootMessageId` is where the run answers.
 */
export const sendVoiceHandoff = async (deps: VoiceHandoffDeps, input: {
  actorContext: AuthorizedActionContext
  session: VoiceSession
  text: string
  clientMessageId?: string
  log: DeliverCreatedMessageInput['log']
}): Promise<VoiceHandoff> => {
  const { actorContext, session } = input
  // Read through the ordinary visibility check, so a person who lost access
  // to the channel mid-call cannot still post into it.
  const thread = await findThreadForUser(deps.prisma, session.threadId, actorContext.actor.actorId,
    actorContext.tenant.organizationId, selectedTeamIdOf(actorContext.tenant),
    actorContext.actionContext.uoaIdentity, actorContext.actionContext.uoaTeamRoles, actorContext)
  if (!thread) throw new VoiceSessionError('THREAD_NOT_FOUND', 'Thread not found', 404)
  // The same containment boundary a typed message crosses: the voice path is
  // not a way around a gate the composer cannot get around.
  if (detectSecrets(input.text).length > 0) {
    throw new VoiceSessionError('SECRET_INTERCEPTED',
      'Nessie did not send this because it contains a credential.', 422)
  }
  let result
  try {
    result = await createThreadMessage(deps.prisma, {
      identityDirectory: deps.identityDirectory,
      content: input.text,
      threadId: thread.id,
      userId: actorContext.actor.actorId,
      actorContext,
      ...(input.clientMessageId ? { clientMessageId: input.clientMessageId } : {}),
      embedding: messageEmbeddingForSender(deps.sharedModelClient, actorContext),
    })
  } catch (error) {
    if (error instanceof ChannelPostForbiddenError) {
      throw new VoiceSessionError('CHANNEL_READ_ONLY', error.message, 403)
    }
    throw error
  }
  // A retry gets the message the first attempt made. Delivering it again would
  // double the run, the push and the announcement.
  if (result.kind === 'replayed') return handoff(result.message, true)
  // The thread went away between the visibility check and the write; the
  // other refusals cannot occur for a plain top-level message.
  if (result.kind !== 'created') throw new VoiceSessionError('THREAD_NOT_FOUND', 'Thread not found', 404)
  await deps.prisma.voiceSession.update({ where: { id: session.id },
    data: { toolCallCount: { increment: 1 } } })
  await deliverCreatedMessage(deps, { actorContext, log: input.log, result, thread })
  return handoff(result.message, false)
}

const handoff = (message: { id: string; rootMessageId: string | null }, replayed: boolean): VoiceHandoff => ({
  messageId: message.id,
  // A top-level message is the root of the reply thread its run answers in.
  rootMessageId: message.rootMessageId ?? message.id,
  replayed,
})

/** How many messages back one poll looks. A call speaks the first answer. */
const REPLY_PAGE_SIZE = 20

/**
 * Assistant messages that landed after the hand-off, in both lanes.
 *
 * A run answers in its trigger's reply thread by default, but a run that
 * judged its answer a standalone contribution posts top-level instead. Reading
 * one lane would silently lose the other half of the time, and a lost answer
 * is an answer the call never speaks. Polled rather than streamed: a run that
 * consumed a privileged source has its live lane cut structurally, while a
 * viewer-entitled read always answers correctly.
 */
export const readAssistantReplies = async (
  prisma: Parameters<typeof listThreadMessages>[0],
  input: {
    anchor: { createdAt: Date; id: string; rootMessageId: string | null }
    organizationId: string
    threadId: string
    viewerUserId: string
    teamId: string
    uoaIdentity?: UoaSessionIdentity
    sourceActor?: AuthorizedActionContext
    personDisplays?: LivePersonDisplayResolver
  },
  readMessages = listThreadMessages,
): Promise<{ createdAt: string; messageId: string; text: string }[]> => {
  const shared = {
    after: input.anchor.createdAt.toISOString(),
    limit: REPLY_PAGE_SIZE,
    organizationId: input.organizationId,
    viewerUserId: input.viewerUserId,
    teamId: input.teamId,
    uoaIdentity: input.uoaIdentity,
    ...(input.sourceActor ? { sourceActor: input.sourceActor } : {}),
    ...(input.personDisplays ? { personDisplays: input.personDisplays } : {}),
  }
  const replyRoot = input.anchor.rootMessageId ?? input.anchor.id
  const [topLevel, inReplyThread] = await Promise.all([
    readMessages(prisma, input.threadId, shared),
    readMessages(prisma, input.threadId, { ...shared, rootMessageId: replyRoot }),
  ])

  return [...topLevel.data, ...inReplyThread.data]
    .filter((message) => message.role === 'assistant' && !message.deletedAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, REPLY_PAGE_SIZE)
    .map((message) => ({
      createdAt: message.createdAt,
      messageId: message.id,
      text: message.content,
    }))
}
