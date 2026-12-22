import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { UntrustedInputReceiptSchema } from '@nessie/schemas'
import { useInputEvidence } from '../../../facades/triggers/hooks'
import { deliverySourceWords, deliveryStatusSentence, runStatusSentence } from '../../../lib/status-sentences'
import { deliverySummary } from '../../../components/features/triggers/TriggerDeliveryTable'
import { formatTimestamp } from '../../../components/features/triggers/trigger-presentation'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'
import type { TriggerView } from './TriggerDetail'

export function TriggerHistory(view: TriggerView) {
  const { t, trigger, title, history } = view.state
  const { state, footer } = useAdminList()
  const [evidence, select] = useState<string>()
  const items = [...view.items]
  items.push({ id: 'deliveries', kind: 'row', label: t('facts.recentDeliveries') })
  const loading = state(history.query, t('detail.loadFailed'), 'deliveries-')
  if (loading) items.push(...loading)
  else if (!history.items.length) items.push({ id: 'no-deliveries', kind: 'empty', label: t('facts.noDeliveries') })
  else for (const delivery of history.items) {
    const id = 'delivery-' + delivery.id
    const meta = formatTimestamp(delivery.createdAt)
    if (delivery.source === 'untrusted') {
      const receipt = UntrustedInputReceiptSchema.safeParse(delivery.payload).data
      const label = [t('intake.' + (receipt?.outcome ?? 'unavailable')), receipt?.category].filter(Boolean).join(' · ')
      const record = receipt?.recordId ? t('intake.record', { id: receipt.recordId }) : null
      items.push({ id, kind: 'row', label, meta, detail: [delivery.id, record].filter(Boolean).join('\n') })
      if (delivery.triggerId === trigger.id && !history.query.isPlaceholderData) items.push({ id: id + '-original',
        kind: 'button', label: t('intake.original'), run: () => select(delivery.id) })
      continue
    }
    const { line, feedback, status } = deliverySummary(delivery)
    const label = [status === 'partial' || status === 'unverified' ? null : deliveryStatusSentence(delivery.status).label,
      delivery.runStatus && delivery.runStatus !== 'completed' ? runStatusSentence(delivery.runStatus).label : null,
      delivery.source === 'repository-feedback' ? t('repository.name') : deliverySourceWords(delivery.source)]
      .filter(Boolean).join(' · ')
    const number = feedback.data?.number
    const detail = [status && (number ? '#' + number + ' · ' : '') + t('repository.feedback.' + status),
      line?.text, line && delivery.status === 'skipped' ? null : delivery.errorMessage].filter(Boolean).join('\n')
    items.push({ id, kind: 'row', label, detail, meta })
  }
  items.push(...footer(history))
  if (!view.sheet && evidence && history.items.some(row => row.id === evidence && row.source === 'untrusted'
    && row.triggerId === trigger.id)) {
    return <Original {...view} items={items} id={evidence} close={() => select(undefined)} />
  }
  return <AdminContent publish={view.publish} title={title} items={items} sheet={view.sheet} />
}

function Original({ publish, items, state, id, close }: TriggerView & { id: string; close: () => void }) {
  const { t: common } = useTranslation('common')
  const { t, trigger, title } = state
  const query = useInputEvidence(trigger.id, id)
  const body: AdminItem[] = query.isPending ? [{ id: 'loading', kind: 'loading' }] :
    query.isError || !query.data ? [{ id: 'expired', kind: 'notice', label: t('intake.expired') }]
      : [{ id: 'body', kind: 'row', label: query.data.body }]
  body.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent publish={publish} title={title} items={items}
    sheet={{ title: t('intake.original'), close, items: body }} />
}
