import type { AssigneeValue } from '../../../shared/AssigneePicker'
import type { TaskPriority } from '../../../../facades/tasks/hooks'

// One unsent task, kept whole: partial field state is what a person loses when
// a dialog is dismissed, so it is what the draft has to hold.
export type TaskDraft = {
  assignee: AssigneeValue
  /** Only a deliberate picker action may change a projected private assignment. */
  assigneeTouched?: boolean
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

/** Old restored drafts cannot turn a private presentation into an implicit handoff. */
export const displayedTaskAssignee = (
  delegated: boolean, baseline: AssigneeValue, draft: Pick<TaskDraft, 'assignee' | 'assigneeTouched'>,
): AssigneeValue => delegated && draft.assigneeTouched !== true ? baseline : draft.assignee

/** Choosing a human explicitly can hand off work even when that human is its displayed delegate owner. */
export const taskAssignmentWasEdited = (
  task: { assigneeDelegated?: boolean; assigneeUserId: string | null; assigneeAgentId: string | null },
  touched: boolean | undefined, next: { assigneeUserId: string | null; assigneeAgentId: string | null },
): boolean => task.assigneeDelegated ? touched === true
  : task.assigneeUserId !== next.assigneeUserId || task.assigneeAgentId !== next.assigneeAgentId
