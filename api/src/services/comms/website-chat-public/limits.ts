import { WEBSITE_CHAT_FIXED_LIMITS } from '@nessie/schemas'

import type { RateLimitDecision, RateLimiter } from '../../rate-limit.js'
import { canonicalizeIpIdentity } from '../../rate-limit-identity.js'

/*
 * The website chat's fixed limits (`WEBSITE_CHAT_FIXED_LIMITS`; api.md →
 * "Public routes"). They are not settings, so they are not in the API's
 * configurable rate-limit table: they are the product's own bounds, counted in
 * the same shared store every replica uses. Each is keyed by structural facts
 * only — a conversation id, a widget and a client address — never by what a
 * visitor wrote. The 3-open-conversations bound is not a rate: intake counts
 * it under the stream's lock.
 */

export const WEBSITE_CHAT_LIMIT_BUCKETS = {
  visitorMessages: 'website_chat.visitor_message.conversation',
  addressMessages: 'website_chat.visitor_message.ip',
  conversationStarts: 'website_chat.conversation_start.ip',
  welcomeTranslationAddress: 'website_chat.welcome_translation.ip',
  welcomeTranslationWidget: 'website_chat.welcome_translation.widget',
} as const

const VISITOR_MESSAGES = { max: WEBSITE_CHAT_FIXED_LIMITS.visitorMessagesPerMinute, windowMs: 60_000 }
const ADDRESS_MESSAGES = { max: WEBSITE_CHAT_FIXED_LIMITS.messagesPerAddressPerMinute, windowMs: 60_000 }
const CONVERSATION_STARTS = { max: WEBSITE_CHAT_FIXED_LIMITS.conversationsPerAddressPerHour, windowMs: 3_600_000 }
const WELCOME_TRANSLATION_ADDRESS = {
  max: WEBSITE_CHAT_FIXED_LIMITS.welcomeTranslationsPerAddressPerHour, windowMs: 3_600_000,
}
const WELCOME_TRANSLATION_WIDGET = {
  max: WEBSITE_CHAT_FIXED_LIMITS.welcomeTranslationsPerWidgetPerHour, windowMs: 3_600_000,
}

type Limiter = Pick<RateLimiter, 'check'>

/** One more visitor message in a conversation: 10 a minute. */
export const countVisitorMessage = (limiter: Limiter, conversationId: string): Promise<RateLimitDecision> =>
  limiter.check(WEBSITE_CHAT_LIMIT_BUCKETS.visitorMessages, VISITOR_MESSAGES, `conversation:${conversationId}`)

/**
 * One more visitor message — a first one included — on a widget from one client address (an IPv6 /64):
 * 30 a minute. The per-conversation bound alone lets one address spread messages over many
 * conversations, each of which a team member, the CRM review and the agent may read.
 */
export const countAddressMessage = (
  limiter: Limiter,
  input: { endpointId: string; ip: string },
): Promise<RateLimitDecision> => limiter.check(
  WEBSITE_CHAT_LIMIT_BUCKETS.addressMessages,
  ADDRESS_MESSAGES,
  `widget:${input.endpointId}:ip:${canonicalizeIpIdentity(input.ip)}`,
)

/** One more conversation started on a widget from one client address (an IPv6 /64): 20 an hour. */
export const countConversationStart = (
  limiter: Limiter,
  input: { endpointId: string; ip: string },
): Promise<RateLimitDecision> => limiter.check(
  WEBSITE_CHAT_LIMIT_BUCKETS.conversationStarts,
  CONVERSATION_STARTS,
  `widget:${input.endpointId}:ip:${canonicalizeIpIdentity(input.ip)}`,
)

/** Cold welcome translations are bounded by both the widget and request address. */
export const countWelcomeTranslation = async (
  limiter: Limiter,
  input: { endpointId: string; ip: string },
): Promise<RateLimitDecision> => {
  const address = await limiter.check(
    WEBSITE_CHAT_LIMIT_BUCKETS.welcomeTranslationAddress,
    WELCOME_TRANSLATION_ADDRESS,
    `widget:${input.endpointId}:ip:${canonicalizeIpIdentity(input.ip)}`,
  )
  if (address.limited) return address
  return limiter.check(
    WEBSITE_CHAT_LIMIT_BUCKETS.welcomeTranslationWidget,
    WELCOME_TRANSLATION_WIDGET,
    `widget:${input.endpointId}`,
  )
}
