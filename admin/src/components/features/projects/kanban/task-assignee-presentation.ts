import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { userDisplayLabel } from '../../../../lib/user-display-label'
import type { AssigneeValue } from '../../../shared/AssigneePicker'

/** A retained human assignment is attributed by its admitted ticket, not a picker directory. */
export const canonicalTaskAssigneeLabel = (
  task: Pick<TaskRecord, 'assigneeUserId' | 'assigneeName' | 'assigneeDelegated'> | null | undefined,
  value: AssigneeValue,
  canonicalPeople: boolean,
): string | undefined => canonicalPeople && task && !task.assigneeDelegated
  && value?.kind === 'user' && value.id === task.assigneeUserId
  ? userDisplayLabel(task.assigneeName) : undefined
