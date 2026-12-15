import { requireVoiceOccurrence } from './voice-occurrence.js'
import type { VoiceSession } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { detectSecrets } from '@nessie/schemas'

import { ChannelPostForbiddenError } from '../channel-posting-policy.js'
import { createThreadMessage, messageEmbeddingForSender } from '../message-create.js'
import { deliverCreatedMessage } from '../message-delivery.js'
import { requireVoiceThreadWriteAccess } from './voice-record-access.js'
import { VoiceSessionError } from './voice-session-caps.js'

import type { RouteDeps } from '../../routes/types.js'

export type VoiceHandoffPostResult = {
  messageId: string
  rootMessageId: string
  replayed: boolean
  createdAt: Date
}

/**
 * Shared server-side conversation hand-off used by both `POST .../pa-send`
 * and GPT-Live WebSocket `delegation.request`.
 *
 * Writes a normal user message in the call's bound conversation (never an ambient
 * thread) so every permission check, approval gate, and secret firewall applies
 * identically to a typed message.
 */
export const postVoiceConversationMessage = async (
  deps: Pick<
    RouteDeps,
    | 'buildChannelRealtimeScopes'
    | 'messageMemoryCaptureConfig'
    | 'prisma'
    | 'realtimeHub'
    | 'sharedModelClient'
    | 'uoaIdentityDirectory'
  >,
  input: {
    actorContext: AuthorizedActionContext
    session: VoiceSession
    text: string
    idempotencyKey?: string
    log: {
      error: (details: Record<string, unknown>, message: string) => void
      warn: (details: Record<string, unknown>, message: string) => void
    }
  },
): Promise<VoiceHandoffPostResult> => {
  const { prisma, sharedModelClient } = deps
  await requireVoiceOccurrence(prisma, input.actorContext, input.session)
  const handoffActor = { ...input.actorContext, actionContext: { ...input.actorContext.actionContext,
    purpose: 'voice.handoff', correlationId: input.session.id } }
  const thread = await requireVoiceThreadWriteAccess(prisma, input.actorContext, input.session, 'user')

  if (detectSecrets(input.text).length > 0) {
    throw new VoiceSessionError(
      'SECRET_INTERCEPTED',
      'Nessie did not send this because it contains a credential.',
      422,
    )
  }

  let result
  try {
    result = await createThreadMessage(prisma, {
      identityDirectory: deps.uoaIdentityDirectory,
      content: input.text,
      threadId: thread.id,
      userId: input.actorContext.actor.actorId,
      actorContext: handoffActor,
      ...(input.idempotencyKey ? { clientMessageId: input.idempotencyKey.slice(0, 200) } : {}),
      embedding: messageEmbeddingForSender(sharedModelClient, input.actorContext),
    })
  } catch (error) {
    if (error instanceof ChannelPostForbiddenError) {
      throw new VoiceSessionError('CHANNEL_READ_ONLY', error.message, 403)
    }
    throw error
  }

  if (result.kind === 'replayed') {
    return {
      messageId: result.message.id,
      rootMessageId: result.message.rootMessageId ?? result.message.id,
      replayed: true,
      createdAt: result.message.createdAt,
    }
  }
  if (result.kind !== 'created') {
    throw new VoiceSessionError('THREAD_NOT_FOUND', 'Thread not found', 404)
  }

  await prisma.voiceSession.update({
    where: { id: input.session.id },
    data: { toolCallCount: { increment: 1 } },
  })

  await deliverCreatedMessage(
    {
      buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes,
      messageMemoryCaptureConfig: deps.messageMemoryCaptureConfig,
      prisma,
      realtimeHub: deps.realtimeHub,
    },
    {
      actorContext: handoffActor,
      log: input.log as never,
      result,
      thread,
    },
  )

  return {
    messageId: result.message.id,
    rootMessageId: result.message.rootMessageId ?? result.message.id,
    replayed: false,
    createdAt: result.message.createdAt,
  }
}
