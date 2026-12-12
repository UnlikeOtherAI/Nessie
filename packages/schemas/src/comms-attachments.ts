import { z } from 'zod'

import { CommsAttachmentKindSchema, type CommsAttachmentKind } from './customer-comms.js'

/*
 * What a Clients message carried beside its words, as stored on the message
 * (`comms_messages.attachment_summary`), and the job that fetches a
 * customer's files (docs/standards/clients-meta-channels.md → "Receiving").
 * The bytes are `Attachment` rows linked by `commsMessageId`; this records
 * which entry each one is, so a message keeps its order and its kind-only
 * entries beside the files Nessie holds.
 */

/** One entry of `comms_messages.attachment_summary`. */
export const CommsStoredAttachmentSchema = z.object({
  kind: CommsAttachmentKindSchema,
  /** The stored file, once its bytes are kept. */
  attachmentId: z.string().uuid().optional(),
  /** Set while Nessie fetches this entry's bytes, and `failed` once it gave up. */
  fetch: z.enum(['pending', 'failed']).optional(),
})
export type CommsStoredAttachment = z.infer<typeof CommsStoredAttachmentSchema>

export const CommsStoredAttachmentsSchema = z.array(CommsStoredAttachmentSchema)

/** The kinds that are files Nessie can fetch and keep; the rest are labels only. */
export const COMMS_FETCHABLE_ATTACHMENT_KINDS: readonly CommsAttachmentKind[] = [
  'image', 'video', 'audio', 'file', 'sticker',
]

export const isFetchableCommsAttachment = (kind: CommsAttachmentKind): boolean =>
  COMMS_FETCHABLE_ATTACHMENT_KINDS.includes(kind)

/** At most this many files of one customer message are kept; later ones stay labels. */
export const COMMS_MESSAGE_FILE_LIMIT = 20

/** The kind a file of this content type is shown as. */
export const commsAttachmentKindOfMime = (mime: string | null | undefined): CommsAttachmentKind => {
  const value = (mime ?? '').toLowerCase()
  if (value.startsWith('image/')) return 'image'
  if (value.startsWith('video/')) return 'video'
  if (value.startsWith('audio/')) return 'audio'
  return 'file'
}

/**
 * The entries a new customer message is stored with: every kind, the
 * fetchable ones marked pending up to the per-message limit.
 */
export const pendingCommsAttachments = (kinds: readonly CommsAttachmentKind[]): CommsStoredAttachment[] => {
  let fetchable = 0
  return kinds.map((kind) => {
    if (!isFetchableCommsAttachment(kind) || fetchable >= COMMS_MESSAGE_FILE_LIMIT) return { kind }
    fetchable += 1
    return { kind, fetch: 'pending' as const }
  })
}

export const COMMS_ATTACHMENT_SYNC_TOPIC = 'comms.attachments.sync'

/**
 * Bring one message's stored files in line with the provider: fetch its
 * pending entries, or — once the customer unsent it — free the files it
 * held. `sources` are the download URLs a webhook delivered, by entry;
 * without them the job asks the provider again (a history import, a retry,
 * an email part, an MMS media list).
 */
export const CommsAttachmentSyncJobPayloadSchema = z.object({
  messageId: z.string().uuid(),
  sources: z.array(z.string().url().max(4_000).nullable()).max(100).optional(),
}).strict()
export type CommsAttachmentSyncJobPayload = z.infer<typeof CommsAttachmentSyncJobPayloadSchema>
