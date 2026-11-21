import { z } from 'zod'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

// Incoming channel webhooks (docs/standards/channel-webhooks.md): a URL another
// tool posts alerts to, each request one message in the channel. The API, the
// admin and the worker share these shapes: the record a channel's Details
// lists, the bodies that manage it, and the metadata a posted message carries.

/** How many webhooks one channel may hold. */
export const CHANNEL_WEBHOOK_LIMIT = 10

/** The longest sender name a webhook may carry. */
export const CHANNEL_WEBHOOK_NAME_MAX = 80

const ChannelWebhookNameSchema = z.string().trim().min(1).max(CHANNEL_WEBHOOK_NAME_MAX)

/** One webhook as its channel's Details lists it. The URL is never part of it. */
export const ChannelWebhookRecordSchema = z.object({
  id: z.string().uuid(),
  channelId: z.string().uuid(),
  name: z.string(),
  /** The token's last four characters, so a person can match a URL they hold. */
  tokenHint: z.string(),
  createdAt: TimestampSchema,
  lastUsedAt: TimestampSchema.nullable(),
  createdBy: z.object({ id: z.string().uuid(), name: z.string().nullable() }).nullable(),
})
export type ChannelWebhookRecord = z.infer<typeof ChannelWebhookRecordSchema>

/**
 * A webhook as it is made or given a new URL: the only answer that carries the
 * URL, because only the token's hash is stored afterwards.
 */
export const ChannelWebhookWithUrlSchema = z.object({
  webhook: ChannelWebhookRecordSchema,
  url: z.string().url(),
})
export type ChannelWebhookWithUrl = z.infer<typeof ChannelWebhookWithUrlSchema>

export const CreateChannelWebhookBodySchema = z.object({ name: ChannelWebhookNameSchema }).strict()
export type CreateChannelWebhookBody = z.infer<typeof CreateChannelWebhookBodySchema>

export const UpdateChannelWebhookBodySchema = z.object({ name: ChannelWebhookNameSchema }).strict()
export type UpdateChannelWebhookBody = z.infer<typeof UpdateChannelWebhookBodySchema>

/**
 * `metadata.channelWebhook` on a message a webhook posted. The name is the
 * webhook's name when the message arrived, so renaming or deleting the webhook
 * never rewrites who an old alert came from.
 */
export const ChannelWebhookMessageMetadataSchema = z.object({
  webhookId: z.string().uuid(),
  name: z.string(),
})
export type ChannelWebhookMessageMetadata = z.infer<typeof ChannelWebhookMessageMetadataSchema>

/** The webhook a message came from, or null when another author wrote it. */
export const readChannelWebhookMessageMetadata = (
  metadata: unknown,
): ChannelWebhookMessageMetadata | null => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const parsed = ChannelWebhookMessageMetadataSchema.safeParse(
    (metadata as Record<string, unknown>).channelWebhook,
  )
  return parsed.success ? parsed.data : null
}
