import type { CommsLatestDelivery } from '@nessie/schemas'

/**
 * What a reply's ticks show, the way a chat app shows them
 * (docs/standards/clients-meta-channels.md, "Receipts"): a clock until it is
 * sent, one tick once the provider accepted it, two once it reached the
 * customer, two in the accent once they opened it. An uncertain or refused
 * send says so in words. Null for a message that is not a reply.
 */
export type ReplyTicks = 'clock' | 'sent' | 'delivered' | 'read' | 'unknown' | 'failed'

export const replyTicks = (delivery: CommsLatestDelivery): ReplyTicks | null => {
  switch (delivery.deliveryState) {
    case null:
      return null
    case 'pending':
    case 'dispatching':
      return 'clock'
    case 'delivery_unknown':
      return 'unknown'
    case 'failed':
      return 'failed'
    case 'sent':
      return delivery.readAt ? 'read' : delivery.deliveredAt ? 'delivered' : 'sent'
  }
}

/** The instant the ticks name: when it was seen, delivered or sent; null for the rest. */
export const replyTicksAt = (ticks: ReplyTicks, delivery: CommsLatestDelivery, sentAt: string): string | null =>
  ticks === 'read' ? delivery.readAt
    : ticks === 'delivered' ? delivery.deliveredAt
      : ticks === 'sent' ? sentAt : null

/** The clock alone today, the date and the clock before today. */
export const receiptTimeLabel = (at: string, locale: string, now: Date = new Date()): string => {
  const date = new Date(at)
  return new Intl.DateTimeFormat(locale, date.toDateString() === now.toDateString()
    ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
