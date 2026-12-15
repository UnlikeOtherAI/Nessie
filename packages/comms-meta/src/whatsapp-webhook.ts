import { arrayOf, instantOf, isRecord, stringOf } from './json.js'

type Route = { businessId: string; phoneId: string; customerId: string; messageId: string; occurredAt: string }
type WhatsAppMedia = { id: string; kind: 'image' | 'audio' | 'video' | 'file' | 'sticker' }

export type WhatsAppInboundEvent = Route & (
  | { kind: 'message'; text: string; media: WhatsAppMedia | null }
  | { kind: 'status'; status: 'sent' | 'delivered' | 'read' | 'failed'; sendKey: string | null }
)

const digits = (value: unknown) => typeof value === 'string' && /^\d{1,32}$/.test(value) ? value : null
const timeOf = (value: unknown) =>
  typeof value === 'string' && /^\d{1,11}$/.test(value) ? instantOf(Number(value) * 1000) : null

/** Called after verification against the exact signed webhook bytes. The envelope selects the account. */
export const normalizeWhatsAppWebhook = (body: unknown): WhatsAppInboundEvent[] => {
  if (!isRecord(body) || body.object !== 'whatsapp_business_account') return []
  const events: WhatsAppInboundEvent[] = []
  for (const entry of arrayOf(body.entry)) {
    if (!isRecord(entry)) continue
    const businessId = digits(entry.id)
    if (!businessId) continue
    for (const change of arrayOf(entry.changes)) {
      if (!isRecord(change) || change.field !== 'messages' || !isRecord(change.value)) continue
      const value = change.value
      const phoneId = isRecord(value.metadata) ? digits(value.metadata.phone_number_id) : null
      if (!phoneId || value.messaging_product !== 'whatsapp') continue
      for (const item of arrayOf(value.messages)) {
        if (!isRecord(item)) continue
        const customerId = digits(item.from)
        const messageId = stringOf(item.id)
        const occurredAt = timeOf(item.timestamp)
        if (!customerId || !messageId || !occurredAt) continue
        const route = { businessId, phoneId, customerId, messageId, occurredAt }
        if (item.type === 'text' && isRecord(item.text) && typeof item.text.body === 'string') {
          events.push({ ...route, kind: 'message', text: item.text.body, media: null })
        } else if (item.type === 'image' || item.type === 'audio' || item.type === 'video'
          || item.type === 'document' || item.type === 'sticker') {
          const media = item[item.type]
          if (!isRecord(media) || !digits(media.id)) continue
          events.push({ ...route, kind: 'message', text: stringOf(media.caption) ?? '',
            media: { id: String(media.id), kind: item.type === 'document' ? 'file' : item.type } })
        }
      }
      for (const item of arrayOf(value.statuses)) {
        if (!isRecord(item)) continue
        const customerId = digits(item.recipient_id)
        const messageId = stringOf(item.id)
        const occurredAt = timeOf(item.timestamp)
        const status = item.status
        if (!customerId || !messageId || !occurredAt ||
          (status !== 'sent' && status !== 'delivered' && status !== 'read' && status !== 'failed')) continue
        events.push({ businessId, phoneId, customerId, messageId, occurredAt, kind: 'status', status,
          sendKey: stringOf(item.biz_opaque_callback_data) })
      }
    }
  }
  return events
}
