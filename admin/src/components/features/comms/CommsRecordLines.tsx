import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CommsConversationRecord } from '@nessie/schemas'

import { crmRecordPath } from '../../../facades/comms-crm/records'
import { useDecideCommsRecord } from '../../../facades/comms/records'
import { Icon, type IconName } from '../../primitives/icons'
import { fullDateLabel } from './inbox-format'

type Translate = ReturnType<typeof useTranslation>['t']

/** A next step's due day, which is a calendar date rather than a moment. */
const dayLabel = (day: string, language: string): string =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`))

/** The failure codes the applier and the approval write; anything else is the CRM's own refusal. */
const FAILURE_REASONS = new Set(['person_required', 'other_team', 'presser_not_on_channel', 'malformed', 'no_record',
  'no_stage_field', 'unknown_stage', 'crm_confirmation', 'record_changed', 'cancelled', 'expired'])

const ICONS: Readonly<Record<CommsConversationRecord['status'], IconName>> = {
  applied: 'check', woke: 'check', scheduled: 'clock', awaiting_approval: 'clock',
  declined: 'x', dropped: 'x', expired: 'circleAlert', failed: 'circleAlert',
}

/**
 * A stage change or a next step, said whole: who it is for, what changes, and
 * for a next step who does it and by when. Every value is plain text — the
 * client's name, the stage and the title came from a customer's messages, so
 * nothing here is read as Markdown or a link.
 */
const proposalLabel = (t: Translate, language: string, record: CommsConversationRecord): string => {
  const { value, proposal } = record
  const client = proposal?.clientLabel ?? t('records.thisClient')
  const phase = record.status === 'applied' ? 'done' : 'proposed'
  if (value.kind === 'stage') {
    return proposal?.currentStage && phase === 'proposed'
      ? t('records.stageFrom', { client, from: proposal.currentStage, to: value.stage })
      : t(`records.stage.${phase}`, { client, stage: value.stage })
  }
  if (value.kind !== 'follow_up') return ''
  return t(`records.followUp.${phase}`, { client, title: value.title,
    assignee: proposal?.assigneeName ?? t('records.unknownAssignee'), date: dayLabel(value.dueDate, language) })
}

/** What one entry says, in the reader's words; an agent's text is shown as it wrote it, as text. */
const recordLabel = (t: Translate, language: string, record: CommsConversationRecord): string => {
  const value = record.value
  switch (value.kind) {
    case 'outcome': return t('records.outcome', { outcome: t(`records.outcomes.${value.outcome}`) })
    case 'note': return t('records.note')
    case 'notify': return t('records.notify', { reason: t(`records.notifyReasons.${value.reason}`) })
    case 'return_at': return t(record.status === 'woke' ? 'records.returned' : 'records.returnAt',
      { time: fullDateLabel(value.at, language) })
    case 'stage':
    case 'follow_up': return proposalLabel(t, language, record)
  }
}

/** Why a settled proposal did not happen, and where to finish it by hand. */
const Trouble = ({ record }: { record: CommsConversationRecord }) => {
  const { t } = useTranslation('comms')
  const reason = record.failureReason ?? record.status
  const reference = record.proposal?.clientRecord
  return (
    <span className="flex basis-full flex-wrap items-center gap-x-2 pl-5 text-[color:var(--warning-text)]">
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {t(`records.failures.${FAILURE_REASONS.has(reason) ? reason : 'crm_refused'}`)}
      </span>
      {reference && (record.status === 'failed' || record.status === 'expired') ? (
        <Link className="text-[color:var(--lnk)] underline" to={crmRecordPath({ kind: 'objects',
          provider: reference.provider, teamId: reference.teamId, objectId: reference.objectId }, reference.recordId)}>
          {t('records.openRecord')}
        </Link>
      ) : null}
    </span>
  )
}

/**
 * What the agent recorded for one customer message, one line each, and
 * whether the message's screening flagged it (docs/standards/clients-records.md
 * → "Admin surface"). A stage change or a next step waits here for a person
 * who answers the channel: Approve applies it as the person who pressed,
 * through the approval every card uses, and is offered only when the whole
 * action can be shown; Cancel declines it. The same lines draw the card in
 * the agent's activity (`CommsRecordApprovalCard`). Nothing else here acts.
 */
export const CommsRecordLines = ({ conversationId, flagged, records }: {
  conversationId: string
  flagged: boolean
  records: CommsConversationRecord[]
}) => {
  const { t, i18n } = useTranslation('comms')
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
        const waiting = record.status === 'awaiting_approval' && record.approvalId ? record.approvalId : null
        // Consent needs the whole action on screen: a next step whose assignee cannot be named is not offered.
        const showable = record.value.kind !== 'follow_up' || Boolean(record.proposal?.assigneeName)
        const trouble = record.status === 'failed' || record.status === 'expired' || record.status === 'declined'
        return (
          <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" data-record-kind={record.kind}
            data-record-status={record.status} key={record.id}>
            <span className="flex min-w-0 items-center gap-1.5 text-[color:var(--tx2)]">
              <Icon name={ICONS[record.status]} size="xs" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {/* A person applied it: the line says what happened, not what the agent asked. */}
                {record.status === 'applied' && (record.kind === 'stage' || record.kind === 'follow_up')
                  ? recordLabel(t, i18n.language, record)
                  : t('records.by', { agent: record.agent.name, what: recordLabel(t, i18n.language, record) })}
              </span>
            </span>
            {waiting ? (
              <span className="basis-full pl-5 text-[color:var(--tx3)]">{t('records.suggestion')}</span>
            ) : null}
            {record.status !== 'applied' && record.status !== 'scheduled' && record.status !== 'woke' && !trouble ? (
              <>
                {/* After the suggestion line the status starts a line of its own, so it needs no separator. */}
                {waiting ? null : <span aria-hidden="true" className="text-[color:var(--tx3)]">·</span>}
                <span className={waiting ? 'pl-5 text-[color:var(--tx3)]' : 'text-[color:var(--tx3)]'}>
                  {waiting && !record.canDecide ? t('records.waitingForResponder')
                    : t(`records.status.${record.status}`)}
                </span>
              </>
            ) : null}
            {trouble ? <Trouble record={record} /> : null}
            {waiting && record.canDecide && !showable ? (
              <span className="basis-full pl-5 text-[color:var(--warning-text)]">{t('records.assigneeUnknown')}</span>
            ) : null}
            {waiting && record.canDecide && showable ? (
              <span className="flex gap-1.5">
                <button className="admin-button admin-button-primary admin-button-compact" disabled={decision.pending}
                  onClick={() => void decide(waiting, 'approved')} type="button">
                  {t('records.approve')}
                </button>
                <button className="admin-button admin-button-secondary admin-button-compact"
                  disabled={decision.pending} onClick={() => void decide(waiting, 'rejected')} type="button">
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
