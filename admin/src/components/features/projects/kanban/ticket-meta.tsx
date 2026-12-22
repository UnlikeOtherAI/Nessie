import { useTranslation } from 'react-i18next'

import { taskEvalPercent, type TaskCardDisplayRecord, type TaskEvalProgress } from '@nessie/schemas'
import { DelegatedTicketIdentity } from '../../../shared/DelegatedTicketIdentity'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { RemotePersonPill } from './RemotePersonPill'
import { PRIORITY_SIGNAL, formatDueDate, isOverdue } from './task-meta'
import { userDisplayLabel } from '../../../../lib/user-display-label'

/**
 * The small facts a ticket carries wherever a row of it is drawn — a board
 * card, and a row of the board's List view — so both draw them alike rather
 * than each keeping a copy (Rule zero §4).
 */

/**
 * How urgent the ticket is: the signal glyph, coloured by priority, its name
 * as the tooltip. A ticket list passes the ticket's eval progress, and the
 * share ticked is printed under the bars in 6 pt type — small enough to leave
 * the row's rhythm alone, large enough to read when looked for. A ticket with
 * no evals shows the bars alone.
 */
export const TicketPriorityGlyph = ({ priority, evals }: {
  priority: TaskCardDisplayRecord['priority']
  evals?: TaskEvalProgress | null
}) => {
  const { t } = useTranslation('projects')
  const glyph = <PriorityBars priority={priority} />
  if (!evals) return glyph
  const named = t('evals.progressNamed', { checked: evals.checked, total: evals.total })
  return (
    <span className="inline-flex shrink-0 flex-col items-center gap-px leading-none" data-eval-progress title={named}>
      {glyph}
      <span aria-hidden className="text-[6pt] font-semibold leading-none tabular-nums text-[color:var(--tx3)]">
        {taskEvalPercent(evals)}%
      </span>
      <span className="sr-only">{named}</span>
    </span>
  )
}

const PriorityBars = ({ priority }: { priority: TaskCardDisplayRecord['priority'] }) => {
  const { t } = useTranslation('projects')
  return (
    <svg
      aria-label={t('taskDialog.priority.named', { priority: t(`taskDialog.priority.${priority}`) })}
      className={`h-3 w-4 shrink-0 ${PRIORITY_SIGNAL[priority]}`}
      data-priority={priority}
      fill="currentColor"
      role="img"
      viewBox="0 0 19 14"
    >
      <title>{t('taskDialog.priority.named', { priority: t(`taskDialog.priority.${priority}`) })}</title>
      {Array.from({ length: { low: 2, medium: 3, high: 4, urgent: 5 }[priority] }, (_, index) => (
        <rect height={(index + 1) * 2 + 2} key={index} width={3} x={index * 4} y={10 - index * 2} />
      ))}
    </svg>
  )
}

/**
 * Who holds the ticket: a colleague or an agent, a provider person Nessie has
 * no account for (named as the provider's), or nobody.
 */
export const TicketAssigneePill = ({
  className = 'max-w-[11rem]',
  interactive = true,
  task,
}: {
  className?: string
  interactive?: boolean
  task: Pick<TaskCardDisplayRecord, 'assigneeName' | 'assigneeDelegated' | 'externalLink' | 'assigneeUserId' | 'assigneeAgentId'>
}) => {
  const { t } = useTranslation('projects')
  const { t: commonT } = useTranslation('common')
  // Saved cards have no profile projection; absence is not Unassigned.
  if (task.assigneeName === undefined && task.externalLink === undefined) return null
  return !task.assigneeDelegated && task.assigneeName === null && task.externalLink?.remoteAssigneeDisplay ? (
    <RemotePersonPill
      className={className}
      displayName={task.externalLink.remoteAssigneeDisplay}
      provider={task.externalLink.provider}
    />
  ) : (
    <Pill
      className={`${className} gap-1 truncate font-semibold`}
      size="sm"
      uppercase={false}
    >
      {task.assigneeDelegated ? (
        <DelegatedTicketIdentity interactive={interactive} owner={{ name: task.assigneeName ?? null }} />
      ) : task.assigneeName ?? (task.assigneeUserId ? userDisplayLabel(null)
        : task.assigneeAgentId ? commonT('unknownAgent') : t('board.assigneeFilter.unassigned'))}
    </Pill>
  )
}

/** The ticket's key, "ERP-42": what a person says to name it. Nothing for a ticket in no project. */
export const TicketKey = ({ className = '', ticketKey }: {
  className?: string
  ticketKey: string | null | undefined
}) => (ticketKey ? (
  <span
    className={`shrink-0 whitespace-nowrap text-xs font-medium tabular-nums text-[color:var(--tx3)] ${className}`}
    data-ticket-key={ticketKey}
  >
    {ticketKey}
  </span>
) : null)

/** How many unfinished tickets this one waits for, from the board read; nothing when it waits for none. */
export const TicketWaitingCount = ({ task }: { task: TaskCardDisplayRecord }) => {
  const { t } = useTranslation('projects')
  const count = 'openDependencyCount' in task && typeof task.openDependencyCount === 'number'
    ? task.openDependencyCount : 0
  if (count === 0) return null
  const named = t('taskDependencies.waitingFor', { count })
  return (
    <span
      className="flex shrink-0 items-center gap-1 text-[10px] text-[color:var(--tx3)]"
      data-ticket-waiting={count}
      title={named}
    >
      <Icon name="clock" size="xs" />
      <span aria-hidden>{count}</span>
      <span className="sr-only">{named}</span>
    </span>
  )
}

/** The deadline, in the danger tone once it has passed. */
export const TicketDuePill = ({ dueDate }: { dueDate: string }) => (
  <Pill
    className="gap-1 whitespace-nowrap font-semibold"
    size="sm"
    tone={isOverdue(dueDate) ? 'danger' : 'muted'}
    uppercase={false}
  >
    {formatDueDate(dueDate)}
  </Pill>
)
