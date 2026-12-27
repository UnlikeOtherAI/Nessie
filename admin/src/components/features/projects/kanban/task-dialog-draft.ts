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
  /** The board these choices belong to when the draft has a destination picker. */
  choicesBoardId?: string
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

/** Fixed destinations already have their own draft slot. A global draft can
 * reopen on a different board if the old one was archived, moved or revoked. */
export const draftForTicketBoard = (draft: TaskDraft, boardId: string | null | undefined): TaskDraft => {
  if (boardId === undefined || (boardId && draft.choicesBoardId === boardId)) return draft
  if (!draft.labelIds?.length && !draft.typeId && !draft.parentTaskId) return draft
  return { ...draft, labelIds: [], typeId: null, parentTaskId: null, choicesBoardId: undefined }
}

export const patchTicketDraft = (
  draft: TaskDraft, patch: Partial<TaskDraft>, boardId: string | null | undefined,
): TaskDraft => {
  // Typing while the board list is loading must not destroy restorable choices.
  if (boardId === undefined || !('labelIds' in patch || 'typeId' in patch || 'parentTaskId' in patch)) {
    return { ...draft, ...patch }
  }
  const next = { ...draftForTicketBoard(draft, boardId), ...patch }
  next.choicesBoardId = boardId && (next.labelIds?.length || next.typeId || next.parentTaskId) ? boardId : undefined
  return next
}

/**
 * Storage entity for an unsent new-task draft.
 *
 * Scoped by project (and board when opened on a board) so an unsubmitted draft
 * started in Project A never bleeds into Project B or carries incompatible
 * board labels/types across boards. Epic sub-tickets stay scoped to their epic,
 * external sources keep their own scope, and `+ Create new -> Ticket` without a
 * fixed project uses its own `new:global` slot.
 */
export const taskCreateDraftScope = ({
  boardId,
  parentTaskId,
  projectId,
  sourceDraftScope,
}: {
  boardId?: string | null
  parentTaskId?: string | null
  projectId?: string | null
  sourceDraftScope?: string | null
}): string => {
  if (sourceDraftScope) return sourceDraftScope
  if (parentTaskId) return `new-in:${parentTaskId}`
  if (projectId) return boardId ? `new:${projectId}:${boardId}` : `new:${projectId}`
  return 'new:global'
}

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
