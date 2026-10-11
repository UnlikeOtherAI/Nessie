import { Check, CheckCheck, CircleAlert, Clock, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointProvider, CommsLatestDelivery } from '@nessie/schemas'

import { receiptTimeLabel, replyTicks, replyTicksAt } from './delivery-ticks'

/**
 * A reply's delivery as ticks (`delivery-ticks.ts`), in a bubble's footer and
 * before an Inbox row's preview. The words — "Delivered 12:04", "Seen 12:10",
 * and for email that it gives no receipt — are the title and the screen
 * reader's text; the two that need a person spell themselves out.
 */
export const CommsDeliveryTicks = ({ delivery, provider, sentAt }: {
  delivery: CommsLatestDelivery
  provider: CommsEndpointProvider
  /** When the reply was sent: the instant a single tick names. */
  sentAt: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const ticks = replyTicks(delivery)
  if (!ticks) return null
  if (ticks === 'unknown' || ticks === 'failed') {
    const unknown = ticks === 'unknown'
    const Glyph = unknown ? TriangleAlert : CircleAlert
    return (
      <span
        className={`comms-delivery ${unknown ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--danger-text)]'}`}
        data-delivery={ticks}
      >
        <Glyph aria-hidden="true" className="h-3 w-3" strokeWidth={2.2} />
        {unknown ? t('timeline.deliveryUnknown') : t('timeline.notSent')}
      </span>
    )
  }
  const at = replyTicksAt(ticks, delivery, sentAt)
  const time = at ? receiptTimeLabel(at, i18n.language) : ''
  const label = ticks === 'clock' ? t(`reader.delivery.${delivery.deliveryState ?? 'pending'}`)
    : ticks === 'sent' ? t(provider === 'email' ? 'reader.delivery.sentNoReceipt' : 'reader.delivery.sentAt', { time })
      : t(ticks === 'read' ? 'reader.delivery.readAt' : 'reader.delivery.deliveredAt', { time })
  const Glyph = ticks === 'clock' ? Clock : ticks === 'sent' ? Check : CheckCheck
  return (
    <span
      className={`comms-delivery ${ticks === 'read' ? 'text-[color:var(--accent)]' : 'text-[color:var(--tx3)]'}`}
      data-delivery={ticks}
      title={label}
    >
      <Glyph aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2.2} />
      <span className="sr-only">{label}</span>
    </span>
  )
}
