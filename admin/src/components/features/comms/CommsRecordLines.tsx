import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsConversationRecord } from '@nessie/schemas'

import { useDecideCommsRecord } from '../../../facades/comms/records'
import { Icon } from '../../primitives/icons'
import { fullDateLabel } from './inbox-format'

/** What one entry says, in the reader's words; an agent's text is quoted as it wrote it. */
const useRecordLabel = () => {
  const { t, i18n } = useTranslation('comms')
  return (record: CommsConversationRecord): string => {
    const value = record.value
    switch (value.kind) {
      case 'outcome': return t('records.outcome', { outcome: t(`records.outcomes.${value.outcome}`) })
      case 'note': return t('records.note')
      case 'notify': return t('records.notify', { reason: t(`records.notifyReasons.${value.reason}`) })
      case 'return_at': return t(record.status === 'woke' ? 'records.returned' : 'records.returnAt',
        { time: fullDateLabel(value.at, i18n.language) })
      case 'stage': return t('records.stage', { stage: value.stage })
      case 'follow_up': return t('records.followUp', { title: value.title, date: value.dueDate })
    }
  }
}

/**
 * What the agent recorded for one customer message, one line each, and
 * whether the message's screening flagged it (docs/standards/clients-records.md
 * → "Admin surface"). A stage change or a next step waits here for a person:
 * Approve applies it as the person who pressed, through the approval every card
 * uses; Cancel declines it. Nothing else here acts.
 */
export const CommsRecordLines = ({ conversationId, flagged, records }: {
  conversationId: string
  flagged: boolean
  records: CommsConversationRecord[]
}) => {
  const { t } = useTranslation('comms')
  const label = useRecordLabel()
  const decision = useDecideCommsRecord(conversationId)
  const [error, setError] = useState('')
  const decide = async (approvalId: string, resolution: 'approved' | 'rejected') => {
    setError('')
    try { await decision.decide(approvalId, resolution) } catch { setError(t('records.decideError')) }
  }
  return (
    <ul className="grid gap-1" data-testid="record-entries">
      {flagged ? (
        <li className="flex items-center gap-1.5 text-xs text-[color:var(--warning-text)]" data-record-flagged="true">
          <Icon name="circleAlert" size="xs" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{t('records.flagged')}</span>
        </li>
      ) : null}
      {records.map((record) => {
        const waiting = record.status === 'awaiting_approval' && record.approvalId
        const trouble = record.status === 'failed' || record.status === 'expired' || record.status === 'dropped'
        return (
          <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-record-kind={record.kind}
            data-record-status={record.status} key={record.id}>
            <span className="flex min-w-0 items-center gap-1.5 text-[color:var(--tx2)]">
              <Icon name={waiting || record.status === 'scheduled' ? 'clock' : 'check'} size="xs" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t('records.by', { agent: record.agent.name, what: label(record) })}
              </span>
            </span>
            {record.status !== 'applied' && record.status !== 'scheduled' && record.status !== 'woke' ? (
              <>
                <span aria-hidden="true" className="text-[color:var(--tx3)]">·</span>
                <span className={trouble ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}>
                  {t(`records.status.${record.status}`)}
                </span>
              </>
            ) : null}
            {waiting ? (
              <span className="flex gap-1.5">
                <button className="admin-button admin-button-primary admin-button-compact" disabled={decision.pending}
                  onClick={() => void decide(record.approvalId!, 'approved')} type="button">
                  {t('records.approve')}
                </button>
                <button className="admin-button admin-button-secondary admin-button-compact"
                  disabled={decision.pending} onClick={() => void decide(record.approvalId!, 'rejected')} type="button">
                  {t('records.cancel')}
                </button>
              </span>
            ) : null}
          </li>
        )
      })}
      {error ? <li className="text-xs text-[color:var(--warning-text)]" role="alert">{error}</li> : null}
    </ul>
  )
}
