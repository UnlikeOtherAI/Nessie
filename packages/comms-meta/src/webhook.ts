import type { CommsAttachmentKind } from '@nessie/schemas'

import type { MetaProvider } from './client.js'
import { arrayOf, instantOf, isRecord, stringOf } from './json.js'

/** One message-level event from a webhook delivery or a history read. */
export type MetaInboundEvent = {
  provider: MetaProvider
  /** The Page id or the Instagram account id. */
  accountId: string
  customerId: string
  /**
   * `message`: the customer wrote. `echo`: the account sent it, from Nessie or
   * anywhere else. `unsent`: the customer took a message back.
   */
  kind: 'message' | 'echo' | 'unsent'
  messageId: string
  text: string
  attachments: CommsAttachmentKind[]
  /**
   * Where each attachment's bytes can be downloaded, by position: the
   * payload URL Meta delivered, or null for one without (a share, a story
   * reply). Absent on a history read, whose files are read again by id.
   */
  attachmentUrls?: Array<string | null>
  /** ISO, from the event's own timestamp. */
  occurredAt: string
  /** An echo's send key, as `sendText` set it. */
  metadata: string | null
}

const PROVIDER_BY_OBJECT: Readonly<Record<string, MetaProvider>> = {
  page: 'facebook',
  instagram: 'instagram',
}

const ATTACHMENT_KINDS: Readonly<Record<string, CommsAttachmentKind>> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
  sticker: 'sticker',
  share: 'share',
  story_mention: 'story_mention',
  reel: 'reel',
  ig_reel: 'reel',
}

const attachmentKind = (attachment: unknown): CommsAttachmentKind => {
  if (!isRecord(attachment)) return 'unsupported'
  const type = stringOf(attachment.type)
  // Messenger delivers a sticker as an image whose payload names the sticker.
  if (type === 'image' && isRecord(attachment.payload)
    && attachment.payload.sticker_id !== undefined && attachment.payload.sticker_id !== null) {
    return 'sticker'
  }
  return (type && Object.hasOwn(ATTACHMENT_KINDS, type) ? ATTACHMENT_KINDS[type] : undefined)
    ?? 'unsupported'
}

const attachmentsOf = (message: Record<string, unknown>): CommsAttachmentKind[] => {
  const kinds = arrayOf(message.attachments).map(attachmentKind)
  if (isRecord(message.reply_to) && isRecord(message.reply_to.story)) kinds.push('story_reply')
  if (message.is_unsupported === true && kinds.length === 0) kinds.push('unsupported')
  return kinds
}

/** An attachment's payload URL, only ever an https address; the fetch decides whether it may be dialled. */
const payloadUrlOf = (attachment: unknown): string | null => {
  if (!isRecord(attachment) || !isRecord(attachment.payload)) return null
  const url = stringOf(attachment.payload.url)
  return url && url.startsWith('https://') ? url : null
}

/** Each kind's download URL, in the same positions as `attachmentsOf`. */
const attachmentUrlsOf = (message: Record<string, unknown>, kinds: readonly CommsAttachmentKind[]) => {
  const urls: Array<string | null> = arrayOf(message.attachments).map(payloadUrlOf)
  while (urls.length < kinds.length) urls.push(null)
  return urls
}

const eventOf = (provider: MetaProvider, accountId: string, item: unknown): MetaInboundEvent | null => {
  if (!isRecord(item) || !isRecord(item.message)) return null
  const message = item.message
  const messageId = stringOf(message.mid)
  const sender = isRecord(item.sender) ? stringOf(item.sender.id) : null
  const recipient = isRecord(item.recipient) ? stringOf(item.recipient.id) : null
  const occurredAt = typeof item.timestamp === 'number' ? instantOf(item.timestamp) : null
  if (!messageId || !sender || !recipient || !occurredAt) return null
  const echo = message.is_echo === true
  const kind = echo ? 'echo' : message.is_deleted === true ? 'unsent' : 'message'
  const attachments = kind === 'unsent' ? [] : attachmentsOf(message)
  return {
    provider,
    accountId,
    customerId: echo ? recipient : sender,
    kind,
    messageId,
    text: kind !== 'unsent' && typeof message.text === 'string' ? message.text : '',
    attachments,
    attachmentUrls: attachmentUrlsOf(message, attachments),
    occurredAt,
    metadata: echo ? stringOf(message.metadata) : null,
  }
}

/**
 * Every message, echo and unsend in a delivery, in delivery order. Anything
 * else — reactions, postbacks, an unknown `object`, a shape that is not
 * Meta's — yields nothing; reads and deliveries are
 * `normalizeMetaReceiptWebhook`'s. It never throws.
 */
export const normalizeMetaWebhook = (body: unknown): MetaInboundEvent[] => {
  if (!isRecord(body) || typeof body.object !== 'string') return []
  const provider = Object.hasOwn(PROVIDER_BY_OBJECT, body.object)
    ? PROVIDER_BY_OBJECT[body.object]
    : undefined
  if (!provider) return []
  const events: MetaInboundEvent[] = []
  for (const entry of arrayOf(body.entry)) {
    if (!isRecord(entry)) continue
    const accountId = stringOf(entry.id)
    if (!accountId) continue
    for (const item of arrayOf(entry.messaging)) {
      const event = eventOf(provider, accountId, item)
      if (event) events.push(event)
    }
  }
  return events
}
