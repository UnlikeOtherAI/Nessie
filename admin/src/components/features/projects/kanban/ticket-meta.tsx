import { useTranslation } from 'react-i18next'

import type { TaskCardDisplayRecord } from '@nessie/schemas'
import { DelegatedTicketIdentity } from '../../../shared/DelegatedTicketIdentity'
import { Pill } from '../../../primitives/Pill'
import { RemotePersonPill } from './RemotePersonPill'
import { PRIORITY_SIGNAL, formatDueDate, isOverdue } from './task-meta'
import { userDisplayLabel } from '../../../../lib/user-display-label'

/**
 * The small facts a ticket carries wherever a row of it is drawn — a board
 * card, and a row of the board's List view — so both draw them alike rather
 * than each keeping a copy (Rule zero §4).
 */

/** How urgent the ticket is: the signal glyph, coloured by priority, its name as the tooltip. */
export const TicketPriorityGlyph = ({ priority }: { priority: TaskCardDisplayRecord['priority'] }) => {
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
  task,
}: {
  className?: string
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
      {task.assigneeDelegated ? <DelegatedTicketIdentity owner={{ name: task.assigneeName ?? null }} />
        : task.assigneeName ?? (task.assigneeUserId ? userDisplayLabel(null)
          : task.assigneeAgentId ? commonT('unknownAgent') : t('board.assigneeFilter.unassigned'))}
    </Pill>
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
