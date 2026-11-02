import { WEBSITE_CHAT_REPLY_MAX_CHARS, type CommsEndpointProvider, type CommsReplyLimit } from '@nessie/schemas'
import {
  commsReplyLimit,
  pauseCommsConversationAutomation,
  websiteChatAutoReplyAlertKey,
  type CommsWebReplyErrorCode,
} from '@nessie/team-admin'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/*
 * `clients_reply` on a website chat (docs/plans/2026-10-16-website-chat/api.md
 * → "Replies and events" and "The public-run boundary"). The send itself is
 * `sendCommsWebReply`, which counts the widget's automatic replies for the UTC
 * day under the endpoint lock. When the widget refuses — its manager paused
 * automatic replies, or the day's are spent — a customer's wake pauses the
 * conversation as a reply limit does and the channel's people are told once
 * for the widget and the day, never once per visitor message. The model reads
 * plain sentences it may act on; no code reaches a visitor.
 */

const WIDGET_STOPS = {
  AUTO_REPLIES_PAUSED: 'Automatic replies on this website chat are paused, so nothing was sent.',
  WIDGET_DAILY_LIMIT_REACHED: 'This website chat has used all of today\'s automatic replies, so nothing was sent.',
} as const satisfies Partial<Record<CommsWebReplyErrorCode, string>>

type WidgetStop = keyof typeof WIDGET_STOPS

const isWidgetStop = (code: CommsWebReplyErrorCode): code is WidgetStop => code in WIDGET_STOPS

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
  if (!isWidgetStop(input.code)) return null
  if (!input.customersWake) return WIDGET_STOPS[input.code]
  await pauseCommsConversationAutomation(context.prisma, {
    organizationId: context.channel.organizationId,
    conversationId: input.conversationId,
    agentId: context.agentId,
    reason: 'limit',
    alertKey: websiteChatAutoReplyAlertKey(input.endpointId, input.code, input.now ?? new Date()),
  })
  return `${WIDGET_STOPS[input.code]} A person has been told. Do not reply.`
}

/** Whether a channel is a website chat, whose replies go to the store its widget reads. */
export const isWebsiteChat = (channel: { provider: CommsEndpointProvider }): boolean => channel.provider === 'web'

/** The longest reply a channel takes, in its own unit; null where no provider sets one. */
export const clientsReplyLimit = (provider: CommsEndpointProvider): CommsReplyLimit | null =>
  provider === 'web' ? { max: WEBSITE_CHAT_REPLY_MAX_CHARS, unit: 'characters' } : commsReplyLimit(provider)
