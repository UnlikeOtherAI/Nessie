import type { Prisma } from '@prisma/client'
import { WebsiteChatLimitsSchema } from '@nessie/schemas'

/*
 * Whether a website chat's agent may still answer today
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary").
 * The widget's day is the UTC day: `autoRepliesDay` and `autoRepliesCount` are
 * what the send counted under the endpoint lock, and a count from an earlier
 * day counts nothing. A manager's pause stops the agent whatever the count.
 */

/** Why a website chat's agent may not answer now, in the codes the send refuses with. */
export type WebsiteChatAutoReplyBlock = 'AUTO_REPLIES_PAUSED' | 'WIDGET_DAILY_LIMIT_REACHED'

/** Midnight UTC of `now`'s day: the day a widget's automatic replies are counted in. */
export const websiteChatUtcDay = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

export const websiteChatAutoReplyBlock = (
  widget: { limits: Prisma.JsonValue; autoRepliesDay: Date | null; autoRepliesCount: number },
  now: Date,
): WebsiteChatAutoReplyBlock | null => {
  const limits = WebsiteChatLimitsSchema.parse(widget.limits)
  if (limits.autoRepliesPaused) return 'AUTO_REPLIES_PAUSED'
  const used = widget.autoRepliesDay?.getTime() === websiteChatUtcDay(now).getTime() ? widget.autoRepliesCount : 0
  return used >= limits.autoRepliesPerDay ? 'WIDGET_DAILY_LIMIT_REACHED' : null
}

/**
 * The one attention alert a widget's stop raises per cause and UTC day: every
 * conversation the pause or the spent day stops shares it, so the channel's
 * people are told once, never once per visitor message.
 */
export const websiteChatAutoReplyAlertKey = (
  endpointId: string,
  block: WebsiteChatAutoReplyBlock,
  now: Date,
): string => `clients-attention:website-chat:${endpointId}:`
  + `${block === 'AUTO_REPLIES_PAUSED' ? 'paused' : 'day-spent'}:${websiteChatUtcDay(now).toISOString().slice(0, 10)}`
