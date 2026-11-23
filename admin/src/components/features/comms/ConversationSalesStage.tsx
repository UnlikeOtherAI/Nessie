import type { CommsConversationDetail } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useConversationSalesStage } from '../../../facades/comms/outbox'
import { LifecycleStageMark } from '../../shared/LifecycleStageMark'
import { salesStageText } from '../../../facades/comms/sales-stage-text'

type Stream = CommsConversationDetail['conversation']['streams'][number]

function StreamStage({ conversationId, streamId }: { conversationId: string; streamId: string }) {
  const { t } = useTranslation('commsOutbox')
  const { query, update } = useConversationSalesStage(conversationId, streamId)
  const data = query.data
  if (!data || query.isError) return null
  const current = data.stages.find(stage => stage.key === data.stage)
  return <div className="grid gap-1">
    <label className="flex items-center gap-2 text-sm">
      {current && <LifecycleStageMark stage={current} />}
      <span>{t('sales.title')}</span>
      <select className="min-w-0 flex-1" disabled={update.isPending} value={current?.key ?? ''}
        onChange={event => update.mutate({ streamId, expectedGeneration: data.generation, stage: event.target.value },
          { onError: () => void query.refetch() })}>
        {!current && <option value="" disabled>—</option>}
        {data.stages.map(stage => <option key={stage.key} value={stage.key}>{salesStageText(t, stage, 'label')}</option>)}
      </select>
    </label>
    {update.isError && <p role="alert" className="text-xs">{t('sales.correctionFailed')}</p>}
  </div>
}

/** A multi-stream conversation may concern different people. Keep each correction bound to its address. */
export function ConversationSalesStage({ conversationId, streams }: { conversationId: string; streams: Stream[] }) {
  const { t } = useTranslation('commsOutbox')
  const [choice, choose] = useState('')
  const eligible = streams.filter(stream => stream.provider === 'email' || stream.provider === 'sms')
  const selected = eligible.find(stream => stream.id === choice) ?? eligible[0]
  if (!selected) return null
  return <div className="grid gap-2">
    {eligible.length > 1 && <label className="grid gap-1 text-sm">{t('sales.address')}
      <select value={selected.id} onChange={event => choose(event.target.value)}>
        {eligible.map(stream => <option key={stream.id} value={stream.id}>{stream.customerAddress}</option>)}
      </select>
    </label>}
    <StreamStage key={selected.id} conversationId={conversationId} streamId={selected.id} />
  </div>
}
