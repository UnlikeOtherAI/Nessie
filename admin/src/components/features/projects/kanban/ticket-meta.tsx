import { useTranslation } from 'react-i18next'
import { faSignal } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'

import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { Pill } from '../../../primitives/Pill'
import { RemotePersonPill } from './RemotePersonPill'
import { PRIORITY_SIGNAL, formatDueDate, isOverdue } from './task-meta'

/**
 * The small facts a ticket carries wherever a row of it is drawn — a board
 * card, and a row of the board's List view — so both draw them alike rather
 * than each keeping a copy (Rule zero §4).
 */

/** How urgent the ticket is: the signal glyph, coloured by priority, its name as the tooltip. */
export const TicketPriorityGlyph = ({ priority }: { priority: TaskRecord['priority'] }) => {
  const { t } = useTranslation('projects')
  return (
    <FontAwesomeIcon
      className={`shrink-0 text-xs ${PRIORITY_SIGNAL[priority]}`}
      icon={faSignal}
      title={t('taskDialog.priority.named', { priority: t(`taskDialog.priority.${priority}`) })}
    />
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
  task: Pick<TaskRecord, 'assigneeName' | 'externalLink'>
}) => {
  const { t } = useTranslation('projects')
  return task.assigneeName === null && task.externalLink?.remoteAssigneeDisplay ? (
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
      {task.assigneeName ?? t('board.assigneeFilter.unassigned')}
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
