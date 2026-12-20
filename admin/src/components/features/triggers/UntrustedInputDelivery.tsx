import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UntrustedInputReceiptSchema } from '@nessie/schemas'
import type { AgentTriggerDeliveryRecord } from '../../../lib/api-client'
import { useInputEvidence } from '../../../facades/triggers/hooks'
import { formatTimestamp } from './trigger-presentation'

type Props = { delivery: AgentTriggerDeliveryRecord }

const Evidence = ({ delivery }: Props) => {
  const { t } = useTranslation('triggers')
  const { data, isError } = useInputEvidence(delivery.triggerId, delivery.id)
  if (!data) return <p>{t(isError ? 'intake.expired' : 'detail.loading')}</p>
  return <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs" dir="auto">{data.body}</pre>
}

export const UntrustedInputDelivery = ({ delivery }: Props) => {
  const { t } = useTranslation('triggers')
  const [open, setOpen] = useState(false)
  const receipt = UntrustedInputReceiptSchema.safeParse(delivery.payload).data
  return <div className="grid gap-1 break-words">
    <p>{t('intake.' + (receipt?.outcome ?? 'unavailable'))}{receipt?.category ? ' · ' + receipt.category : null}</p>
    <span className="text-xs text-[color:var(--tx3)]">{delivery.id}</span>
    {receipt?.recordId ? <span className="text-xs">{t('intake.record', { id: receipt.recordId })}</span> : null}
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-xs">{t('intake.original')}</summary>
      {open ? <Evidence delivery={delivery} /> : null}
    </details>
    <time className="text-xs sm:hidden" dateTime={delivery.createdAt}>{formatTimestamp(delivery.createdAt)}</time>
  </div>
}
