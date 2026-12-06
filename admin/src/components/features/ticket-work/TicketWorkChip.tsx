import { InactiveAssignmentRules } from './InactiveAssignmentRules'
import { TicketGoalControls } from './TicketGoalControls'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TicketWorkChipRecord, TicketWorkHistoryEntry, TicketWorkSkipNotice } from '@nessie/schemas'

import { useCancelTicketWorkReminder, useStartTicketWork, useTaskTicketWork } from '../../../facades/ticket-work/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { DelegatedTicketIdentity } from '../../shared/DelegatedTicketIdentity'
import { UserAvatar } from '../../shared/UserAvatar'
import { AgentAvatar } from '../../shared/AgentAvatar'
import {
  refusedReentryOf,
  TICKET_WORK_STATUS_DOT,
  ticketWorkStatusLabel,
  ticketSkipSentence,
  ticketWorkHeadline,
  ticketWorkHistoryLine,
  ticketWorkMachineRefusalLine,
  ticketWorkQuestionLine,
  ticketWorkReminderLine,
  ticketWorkStateLine,
  ticketWorkWakeLine,
} from './ticket-work-presentation'

/**
 * The work chip in the ticket dialog (docs/standards/ticket-work.md → "What
 * the project sees"): which agent works the ticket, where the work stands and
 * why — its place in the machine queue, a machine gone offline, machine access
 * not set up or paused — when it last woke and for what, and why that wake ran
 * without a machine, the reminder it set (with Cancel for whoever can edit the
 * board) and a question it waits on, and the way into its work thread for a
 * reader who may open it. A reader who may not sees the same state and no
 * link. It names no machine.
 *
 * A move that started nothing is said here too, until work starts after it:
 * the person who moved the ticket is the one who needs to know. A move back
 * that left parked work parked is said on that work's own row instead. The
 * ticket's work history — each start, park, resume and end, and who caused
 * it — folds away beneath.
 */

/**
 * The agent's pending `check_back_in`, with Cancel for a viewer who can edit
 * the board. Everyone else who reads the ticket sees when the agent checks
 * back, and no door the route would refuse.
 */
const ReminderLine = ({ canCancel, record, taskId }: {
  canCancel: boolean
  record: TicketWorkChipRecord
  taskId: string
}) => {
  const { t } = useTranslation('triggers')
  const cancel = useCancelTicketWorkReminder(taskId)
  const [failure, setFailure] = useState<string | null>(null)
  const line = ticketWorkReminderLine(record)
  if (!line || !record.pendingReminder) return null
  const reminderId = record.pendingReminder.id
  const press = () => {
    setFailure(null)
    cancel.mutate(reminderId, {
      // Said beside the reminder it was about, in the route's own words.
      onError: (error) => setFailure(formErrorMessage(error, t('ticket.workUi.reminderCancelFailed'))),
    })
  }
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-[color:var(--tx2)]" data-testid="ticket-work-reminder">
      <span className="break-words">{line}</span>
      {canCancel ? (
        <button
          className="text-xs font-semibold text-[color:var(--lnk)] hover:underline disabled:opacity-60"
          disabled={cancel.isPending}
          onClick={press}
          type="button"
        >
          {cancel.isPending ? t('ticket.workUi.cancelling') : t('ticket.workUi.cancel')}
        </button>
      ) : null}
      {failure ? <span className="basis-full text-[color:var(--danger-text)]" role="alert">{failure}</span> : null}
    </div>
  )
}

const WorkRow = ({ canCancelReminder, lastSkip, record, taskId }: {
  canCancelReminder: boolean
  lastSkip: TicketWorkSkipNotice | null
  record: TicketWorkChipRecord
  taskId: string
}) => {
  const { token } = useAuthSession()
  const { t } = useTranslation('triggers')
  const wake = ticketWorkWakeLine(record)
  const machineRefusal = ticketWorkMachineRefusalLine(record)
  const state = ticketWorkStateLine(record, lastSkip)
  const question = ticketWorkQuestionLine(record)
  return (
    <div
      className="flex items-start gap-2.5 rounded-lg border border-[color:var(--sep)] bg-[color:var(--main)] px-3 py-2"
      data-testid="ticket-work-chip"
      data-work-status={record.status}
    >
      <span className="relative mt-0.5 inline-flex shrink-0">
        <AgentAvatar agentId={record.agent.id} size="xs" token={token} />
        <span
          aria-hidden
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-[color:var(--main)]"
          style={{ background: TICKET_WORK_STATUS_DOT[record.status] }}
        />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="break-words text-sm font-semibold text-[color:var(--tx)]" data-testid="ticket-work-headline">
          {ticketWorkHeadline(record)}
        </div>
        {record.startedByName ? (
          <div className="text-xs text-[color:var(--tx3)]">{t('ticket.workUi.startedBy', { name: record.startedByName })}</div>
        ) : null}
        {wake ? <div className="text-xs text-[color:var(--tx2)]">{wake}</div> : null}
        {machineRefusal ? (
          <div className="break-words text-xs text-[color:var(--tx2)]" data-testid="ticket-work-machine-refusal">
            {machineRefusal}
          </div>
        ) : null}
        <TicketGoalControls id={record.id} enabled={record.goalEnabled === true} canEdit={canCancelReminder} />
        <ReminderLine canCancel={canCancelReminder} record={record} taskId={taskId} />
        {question ? (
          <div className="text-xs text-[color:var(--tx2)]" data-testid="ticket-work-question">{question}</div>
        ) : null}
        {state ? (
          <div
            className={`text-xs ${record.status === 'failed' ? 'text-[color:var(--danger-text)]' : 'text-[color:var(--tx2)]'}`}
            data-testid="ticket-work-state"
          >
            {state}
          </div>
        ) : null}
        {record.thread ? (
          <Link
            className="mt-0.5 justify-self-start text-xs font-semibold text-[color:var(--lnk)] hover:underline"
            to={`/channels/${encodeURIComponent(record.thread.channelId)}/threads/${encodeURIComponent(record.thread.id)}`}
          >
            {t('ticket.workUi.openThread')}
          </Link>
        ) : null}
      </div>
    </div>
  )
}

const WorkHistory = ({ history }: { history: TicketWorkHistoryEntry[] }) => {
  const { t } = useTranslation('triggers')
  return (
    <details className="group text-xs text-[color:var(--tx2)]" data-testid="ticket-work-history">
      <summary className="cursor-pointer select-none font-semibold text-[color:var(--tx2)] hover:text-[color:var(--tx)]">
        {t('ticket.workUi.workHistory', { count: history.length })}
      </summary>
      <ol className="mt-1.5 grid gap-1 border-l border-[color:var(--sep)] pl-3">
        {history.map((entry) => (
          <li className="break-words" data-work-event={entry.eventType} key={entry.id}>
            {entry.delegatedOwner || entry.byDelegatedOwner ? (
              <DelegatedTicketIdentity owner={(entry.delegatedOwner ?? entry.byDelegatedOwner)!}
                label={ticketWorkHistoryLine(entry, true)}>{ticketWorkHistoryLine(entry)}</DelegatedTicketIdentity>
            ) : ticketWorkHistoryLine(entry)}
          </li>
        ))}
      </ol>
    </details>
  )
}

const DelegatedWorkAvatar = ({ owner }: { owner: import('@nessie/schemas').DelegatedTicketOwner }) => {
  const { token } = useAuthSession()
  const { t: commonT } = useTranslation('common')
  return <UserAvatar userId={owner.userId} displayName={owner.name ?? commonT('delegatedTicket.formerMember')}
    size={24} token={token} />
}

export const TicketWorkChip = ({ taskId, assignmentAction }: {
  taskId: string
  assignmentAction?: (agentId: string) => (() => void) | undefined
}) => {
  const { t } = useTranslation('triggers')
  const { data } = useTaskTicketWork(taskId)
  const start = useStartTicketWork(taskId)
  const startableTriggers = data?.startableAssignmentTriggers ?? []
  const records = data?.records ?? []
  const inactiveTriggers = data?.inactiveAssignmentTriggers ?? []
  const delegated = data?.delegated ?? []
  const lastSkip = data?.lastSkip ?? null
  const history = data?.history ?? []
  const canCancelReminder = data?.viewerCanEditBoard === true
  const assign = canCancelReminder && lastSkip?.assignmentAgentId
    ? assignmentAction?.(lastSkip.assignmentAgentId) : undefined
  // A refused move back is said on the parked work's own row, not twice.
  const skipOnRow = records.some((record) => refusedReentryOf(record, lastSkip) !== null)
  if (records.length === 0 && delegated.length === 0 && !lastSkip && history.length === 0
    && inactiveTriggers.length === 0 && startableTriggers.length === 0 && !data?.noAssignmentTrigger) return null
  return (
    <section aria-label={t('ticket.workUi.ariaLabel')} className="grid gap-2">
      {startableTriggers.map((trigger) => (
        <div className="flex items-center gap-2 text-sm" key={trigger.id}>
          <span>{trigger.name}</span>
          <button type="button" className="admin-button admin-button-secondary"
            disabled={start.isPending} onClick={() => start.mutate(trigger.id)}>
            {t('detail.runNow')}
          </button>
        </div>
      ))}
      {start.isError ? <p role="alert">{formErrorMessage(start.error, t('detail.fireFailed'))}</p> : null}
      {start.isSuccess && startableTriggers.length > 0 ? <p role="status">{t('detail.ticketStartQueued')}</p> : null}
      {data?.noAssignmentTrigger ? <p className="text-xs">{t('detail.noAssignmentTrigger')}</p> : null}
      <InactiveAssignmentRules rules={inactiveTriggers} />
      {delegated.map((record, index) => (
        <div className="flex min-w-0 items-center gap-2.5 rounded-lg border border-[color:var(--sep)] px-3 py-2"
          data-testid="delegated-ticket-work" key={`${record.owner.userId}:${index}`}>
          <DelegatedWorkAvatar owner={record.owner} />
          <div className="min-w-0 break-words text-sm">
            <DelegatedTicketIdentity owner={record.owner} /> · {ticketWorkStatusLabel(record.status)}
          </div>
        </div>
      ))}
      {records.map((record) => (
        <WorkRow
          canCancelReminder={canCancelReminder}
          key={record.id}
          lastSkip={lastSkip}
          record={record}
          taskId={taskId}
        />
      ))}
      {lastSkip && !skipOnRow ? (
        <p
          className="rounded-lg border border-dashed border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx2)]"
          data-testid="ticket-work-skip"
        >
          <span className="font-semibold text-[color:var(--tx)]">{lastSkip.agentName}:</span>{' '}
          {ticketSkipSentence(lastSkip.reason, { reentry: lastSkip.reentry })}
          {assign ? <button className="block text-left font-semibold text-[color:var(--lnk)] hover:underline"
            onClick={assign} type="button">{t('ticket.workUi.assignAgent', { agent: lastSkip.agentName })}</button> : null}
        </p>
      ) : null}
      {history.length > 0 ? <WorkHistory history={history} /> : null}
    </section>
  )
}
