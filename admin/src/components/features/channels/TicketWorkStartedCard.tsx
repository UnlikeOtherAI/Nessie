import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { readTicketWorkStarted } from '@nessie/schemas'

import { useListedTasks } from '../../../facades/tasks/hooks'
import { useTaskTicketWork } from '../../../facades/ticket-work/hooks'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { TaskLineButton } from '../projects/kanban/KanbanCard'
import { TICKET_WORK_STATUS_DOT, ticketWorkStatusLabel } from '../ticket-work/ticket-work-presentation'
import { TicketRowsSkeleton } from './message-card-fallbacks'
import { TicketDialogOverChat } from './TicketDialogOverChat'

/**
 * The agent's acknowledgement that it started work on a ticket, in the
 * conversation of the person whose assignment or move started it
 * (docs/standards/ticket-work.md → "Started-work acknowledgement").
 *
 * The message holds only the work and ticket ids (`ticketWorkStarted`); the
 * card reads both for this viewer now. The ticket is the board's own line,
 * which opens the board's dialog over the chat like a ticket list's row does;
 * a viewer who may no longer see the ticket gets no row. The work's status
 * and the way into its work thread come from the ticket's own work read, and
 * only while that read still lists this work. The message text is the plain
 * twin the agent remembers; the feed hides it where the card is drawn.
 */
export const TicketWorkStartedCard = ({ metadata, projectedReceipt = false }: {
  metadata: Record<string, unknown> | undefined
  projectedReceipt?: boolean
}) => {
  const started = readTicketWorkStarted(metadata)
  return started
    ? <StartedWork projectedReceipt={projectedReceipt} taskId={started.taskId} workId={started.workId} />
    : null
}

const StartedWork = ({ projectedReceipt, taskId, workId }: {
  projectedReceipt: boolean
  taskId: string
  workId: string
}) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const tasks = useListedTasks([taskId])
  const work = useTaskTicketWork(taskId)
  const [open, setOpen] = useState(false)
  useTranscriptRowRetention(open)
  const task = tasks.data?.find(row => row.id === taskId)
  const record = work.data?.records.find(row => row.id === workId)
  return <ChatCardShell className="grid grid-cols-1 gap-2" testId="ticket-work-started-card">
    <strong className="px-1 text-sm">{t('ticketWorkStarted.title')}</strong>
    {tasks.isPending ? <TicketRowsSkeleton count={1} /> : tasks.isError ? <div className="px-1 text-xs" role="alert">
      {t('ticketWorkStarted.loadFailed')}{' '}
      <button className="underline" onClick={() => void tasks.refetch()} type="button">{common('retry')}</button>
    </div> : task ? <TaskLineButton onOpen={() => setOpen(true)} task={task} />
      : <p className="px-1 text-xs">{t('ticketWorkStarted.unavailable')}</p>}
    {record ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs" data-work-status={record.status}>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full"
          style={{ background: TICKET_WORK_STATUS_DOT[record.status] }} />
        {t('ticketWorkStarted.status', { status: ticketWorkStatusLabel(record.status) })}
      </span>
      {record.thread ? <Link className="font-semibold text-[color:var(--lnk)] hover:underline"
        to={`/channels/${encodeURIComponent(record.thread.channelId)}/threads/${encodeURIComponent(record.thread.id)}`}>
        {t('ticketWorkStarted.openThread')}
      </Link> : null}
    </div> : null}
    {open ? <TicketDialogOverChat onClose={() => setOpen(false)} readOnly={projectedReceipt} taskId={taskId} /> : null}
  </ChatCardShell>
}
