import type { AssigneeValue } from '../../../shared/AssigneePicker'
import type { TaskPriority } from '../../../../facades/tasks/hooks'

// One unsent task, kept whole: partial field state is what a person loses when
// a dialog is dismissed, so it is what the draft has to hold.
export type TaskDraft = {
  assignee: AssigneeValue
  columnId: string | null
  detail: string
  due: string
  fieldValues: Record<string, unknown>
  /** The ticket's labels, replace-set on save. */
  labelIds: string[]
  /** What the ticket is on its home board; null is "No type". */
  typeId: string | null
  /** The epic it sits in, on its home board; null is "in no epic". */
  parentTaskId: string | null
  /** Create mode: images uploaded into the description before the ticket exists. */
  pendingAttachmentIds: string[]
  priority: TaskPriority
  purpose: string
  title: string
}

export type PatchTaskDraft = (patch: Partial<TaskDraft>) => void
