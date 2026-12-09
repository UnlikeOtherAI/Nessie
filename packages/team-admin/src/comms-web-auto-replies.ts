import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  WebsiteChatLimitsSchema,
} from '@nessie/schemas'

/*
 * A website chat's automatic replies
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary").
 * The one stop is a manager's pause. The widget's day is the UTC day:
 * `autoRepliesDay` and `autoRepliesCount` are what the send counted under the
 * endpoint lock, and a count from an earlier day counts nothing.
 * `autoRepliesPerDay` is the number at which the channel's managers are told
 * once that day; replies go on.
 */

/** Midnight UTC of `now`'s day: the day a widget's automatic replies are counted in. */
export const websiteChatUtcDay = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/** Whether a manager has paused this widget's automatic replies. */
export const websiteChatAutoRepliesPaused = (widget: { limits: Prisma.JsonValue }): boolean =>
  WebsiteChatLimitsSchema.parse(widget.limits).autoRepliesPaused

/**
 * The one attention alert a manager's pause raises per UTC day: every
 * conversation the pause stops shares it, so the channel's people are told
 * once, never once per visitor message.
 */
export const websiteChatPausedAlertKey = (endpointId: string, now: Date): string =>
  `clients-attention:website-chat:${endpointId}:paused:${websiteChatUtcDay(now).toISOString().slice(0, 10)}`

/**
 * The day's automatic replies reached the number its managers asked to be told
 * at. Queued with the reply that reached it, or any later one when the number
 * was lowered mid-day; the key makes it one alert per widget and UTC day.
 */
export const queueWebsiteChatReplyVolumeAlert = async (
  tx: Prisma.TransactionClient,
  input: { endpointId: string; now: Date },
): Promise<void> => {
  const day = websiteChatUtcDay(input.now).toISOString().slice(0, 10)
  await enqueueQueueJob(tx, {
    topic: COMMS_ATTENTION_ALERT_TOPIC,
    payload: CommsAttentionAlertJobPayloadSchema.parse({
      reason: 'website_chat_busy', endpointId: input.endpointId, day,
    }),
    idempotencyKey: `clients-attention:website-chat:${input.endpointId}:busy:${day}`,
  })
}
