import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { readTicketProgress } from '@nessie/schemas'

import { ticketHistoryFeed, useTicketHistory } from '../../../facades/tasks/history'
import { TicketWorkHistoryLine } from '../ticket-work/TicketWorkHistoryLine'
import { ActivityGroup } from '../../shared/activity/ActivityGroup'
import { statusLabel } from '../projects/kanban/kanban-config'
import { Icon } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { useListedTasks } from '../../../facades/tasks/hooks'
import { useTaskTicketWork } from '../../../facades/ticket-work/hooks'
import { useTranscriptRowRetention } from '../../primitives/transcript-row-state'
import { TaskLineButton } from '../projects/kanban/KanbanCard'
import { TICKET_WORK_STATUS_DOT, ticketWorkStatusLabel } from '../ticket-work/ticket-work-presentation'
import { TicketRowsSkeleton } from './message-card-fallbacks'
import { QueryChatCard } from './QueryChatCard'
import { TicketDialogOverChat } from './TicketDialogOverChat'

/** Both pointer versions use the board row and the viewer's current ticket access.
 * Only bound work can open a work thread. Keep history unmounted until requested. */
export const TicketWorkStartedCard = ({ metadata, projectedReceipt = false }: {
  metadata: Record<string, unknown> | undefined
  projectedReceipt?: boolean
}) => {
  const started = readTicketProgress(metadata)
  return started
    ? <StartedWork projectedReceipt={projectedReceipt} taskId={started.taskId}
        workId={started.schemaVersion === 1 ? started.workId : null} />
    : null
}

const StartedWork = ({ projectedReceipt, taskId, workId }: {
  projectedReceipt: boolean
  taskId: string
  workId: string | null
}) => {
  const { t } = useTranslation('channels')
  const { t: projects } = useTranslation('projects')
  const tasks = useListedTasks([taskId])
  const work = useTaskTicketWork(workId ? taskId : undefined)
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  useTranscriptRowRetention(open || expanded)
  const task = tasks.isError ? undefined : tasks.data?.find(row => row.id === taskId)
  const record = task && !work.isError ? work.data?.records.find(row => row.id === workId) : undefined
  return (
    <QueryChatCard
      className="grid grid-cols-1 gap-2"
      empty={!task}
      emptyLabel={t('ticketWorkStarted.unavailable')}
      errorLabel={t('ticketWorkStarted.loadFailed')}
      footer={(
        <>
          {task ? <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs">
            {record ? (
              <span className="inline-flex items-center gap-1.5" data-work-status={record.status}>
                <span aria-hidden className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: TICKET_WORK_STATUS_DOT[record.status] }} />
                {t('ticketWorkStarted.status', { status: ticketWorkStatusLabel(record.status) })}
              </span>
            ) : null}
            {record?.thread ? <Link className="font-semibold text-[color:var(--lnk)] hover:underline"
              to={`/channels/${encodeURIComponent(record.thread.channelId)}/threads/${encodeURIComponent(record.thread.id)}`}>
              {t('ticketWorkStarted.openThread')}
            </Link> : null}
            <button aria-expanded={expanded} type="button" onClick={() => setExpanded(value => !value)}
              className="inline-flex items-center gap-1 font-semibold text-[color:var(--lnk)] hover:underline focus-visible:underline pointer-coarse:min-h-11">
              {projects('taskDialog.activityTab')}<Icon name={expanded ? 'chevronDown' : 'chevronRight'} size="xs" />
            </button>
          </div> : null}
          {task && expanded ? <TicketTimeline taskId={taskId} /> : null}
          {task && open ? <TicketDialogOverChat
            onClose={() => setOpen(false)}
            readOnly={projectedReceipt}
            taskId={taskId}
          /> : null}
        </>
      )}
      header={task ? <div className="flex items-center justify-between gap-2 px-1">
        <strong className="text-sm">{t('ticketWorkStarted.title')}</strong>
        <Pill size="sm">{statusLabel(task.status, projects)}</Pill>
      </div> : null}
      loading={<TicketRowsSkeleton count={1} />}
      query={tasks}
      testId="ticket-work-started-card"
    >
      {task ? <TaskLineButton onOpen={() => setOpen(true)} task={task} /> : null}
    </QueryChatCard>
  )
}

const TicketTimeline = ({ taskId }: { taskId: string }) => {
  const history = useTicketHistory(taskId, true)
  return <ActivityGroup feed={ticketHistoryFeed(history)}
    renderWork={entry => <TicketWorkHistoryLine entry={entry} />} />
}
