import { WEBSITE_CHAT_REPLY_MAX_CHARS, type CommsEndpointProvider, type CommsReplyLimit } from '@nessie/schemas'
import {
  commsReplyLimit,
  pauseCommsConversationAutomation,
  websiteChatPausedAlertKey,
  type CommsWebReplyErrorCode,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/*
 * `clients_reply` on a website chat (docs/plans/2026-10-16-website-chat/api.md
 * → "Replies and events" and "The public-run boundary"). The send itself is
 * `sendCommsWebReply`, which counts the widget's automatic replies for the UTC
 * day under the endpoint lock. The widget refuses only when its manager paused
 * automatic replies: a customer's wake then pauses the conversation as a reply
 * limit does and the channel's people are told once for the widget and the
 * day, never once per visitor message. The model reads plain sentences it may
 * act on; no code reaches a visitor.
 */

const PAUSED = 'Automatic replies on this website chat are paused, so nothing was sent.'

/**
 * The sentence for the widget's own refusal, after pausing the conversation
 * when a customer's message woke the run; null for any other refusal, which
 * the shared refusal sentences answer.
 */
export const websiteChatStopRefusal = async (
  context: BuiltinToolRuntimeContext,
  input: { code: CommsWebReplyErrorCode; conversationId: string; endpointId: string; customersWake: boolean
    now?: Date },
): Promise<string | null> => {
  if (input.code !== 'AUTO_REPLIES_PAUSED') return null
  if (!input.customersWake) return PAUSED
  await pauseCommsConversationAutomation(context.prisma, {
    organizationId: context.channel.organizationId,
    conversationId: input.conversationId,
    agentId: context.agentId,
    reason: 'limit',
    alertKey: websiteChatPausedAlertKey(input.endpointId, input.now ?? new Date()),
  })
  return `${PAUSED} A person has been told. Do not reply.`
}

/** Whether a channel is a website chat, whose replies go to the store its widget reads. */
export const isWebsiteChat = (channel: { provider: CommsEndpointProvider }): boolean => channel.provider === 'web'

/** The longest reply a channel takes, in its own unit; null where no provider sets one. */
export const clientsReplyLimit = (provider: CommsEndpointProvider): CommsReplyLimit | null =>
  provider === 'web' ? { max: WEBSITE_CHAT_REPLY_MAX_CHARS, unit: 'characters' } : commsReplyLimit(provider)
