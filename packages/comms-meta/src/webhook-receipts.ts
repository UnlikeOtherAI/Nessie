import type { MetaProvider } from './client.js'
import { arrayOf, instantOf, isRecord, stringOf } from './json.js'

/**
 * A customer's device reporting on what the account sent them: Messenger's
 * `message_deliveries` (`delivery`) and `message_reads` (`read`), and
 * Instagram's `messaging_seen` (`read`). Meta reports a watermark — every
 * message the account sent at or before that instant — and, sometimes, the
 * ids of the messages it means: a Messenger delivery's `mids`, an Instagram
 * read's `mid`. A read implies delivery.
 */
export type MetaReceiptEvent = {
  provider: MetaProvider
  /** The Page id or the Instagram account id the delivery is for. */
  accountId: string
  customerId: string
  kind: 'delivered' | 'read'
  /** ISO; null when Meta named only messages. */
  watermark: string | null
  /** The account's messages Meta named; everything sent before the newest of them is covered too. */
  messageIds: string[]
  /** ISO, from the event's own timestamp: when the customer's device reported it. */
  occurredAt: string
}

const PROVIDER_BY_OBJECT: Readonly<Record<string, MetaProvider>> = {
  page: 'facebook',
  instagram: 'instagram',
}

/** A watermark is Unix milliseconds; nothing else is one. */
const watermarkOf = (value: unknown): string | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? instantOf(value) : null

const messageIdsOf = (receipt: Record<string, unknown>): string[] => [
  ...arrayOf(receipt.mids).flatMap((mid) => {
    const id = stringOf(mid)
    return id ? [id] : []
  }),
  ...(stringOf(receipt.mid) ? [stringOf(receipt.mid)!] : []),
]

const receiptOf = (provider: MetaProvider, accountId: string, item: unknown): MetaReceiptEvent | null => {
  if (!isRecord(item)) return null
  const kind = isRecord(item.read) ? 'read' : isRecord(item.delivery) ? 'delivered' : null
  const receipt = kind === 'read' ? item.read : kind === 'delivered' ? item.delivery : null
  if (!kind || !isRecord(receipt)) return null
  const customerId = isRecord(item.sender) ? stringOf(item.sender.id) : null
  const recipient = isRecord(item.recipient) ? stringOf(item.recipient.id) : null
  const occurredAt = typeof item.timestamp === 'number' ? instantOf(item.timestamp) : null
  // The account's own reads of a customer's messages are not a receipt for anything it sent.
  if (!customerId || !recipient || !occurredAt || customerId === accountId) return null
  const watermark = watermarkOf(receipt.watermark)
  const messageIds = messageIdsOf(receipt)
  if (!watermark && messageIds.length === 0) return null
  return { provider, accountId, customerId, kind, watermark, messageIds, occurredAt }
}

/**
 * Every delivery and read receipt in a delivery, in delivery order. Messages,
 * echoes, comments and anything Meta adds later yield nothing; a receipt that
 * names neither a watermark nor a message is dropped. It never throws.
 */
export const normalizeMetaReceiptWebhook = (body: unknown): MetaReceiptEvent[] => {
  if (!isRecord(body) || typeof body.object !== 'string') return []
  const provider = Object.hasOwn(PROVIDER_BY_OBJECT, body.object)
    ? PROVIDER_BY_OBJECT[body.object]
    : undefined
  if (!provider) return []
  const receipts: MetaReceiptEvent[] = []
  for (const entry of arrayOf(body.entry)) {
    if (!isRecord(entry)) continue
    const accountId = stringOf(entry.id)
    if (!accountId) continue
    for (const item of arrayOf(entry.messaging)) {
      const receipt = receiptOf(provider, accountId, item)
      if (receipt) receipts.push(receipt)
    }
  }
  return receipts
}
