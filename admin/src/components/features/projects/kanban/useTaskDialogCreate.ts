import { useRef, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'

import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { taskCreationUnconfirmed } from '../../../../facades/tasks/create'
import { type CreateTaskInput, type TaskRecord, useCreateTask } from '../../../../facades/tasks/hooks'
import { taskAssignmentError } from './task-assignment-errors'
import type { PatchTaskDraft, TaskDraft } from './task-dialog-draft'
import { taskHierarchyRefusal, type TaskHierarchyRefusal } from './task-hierarchy-errors'
import { fromDateInputValue } from './task-meta'

/** Where the dialog is about to put a new ticket, as the person has chosen it. */
export type TaskDialogDestination = { projectId: string | null; boardId: string | null }

/** What a source's own parts of the dialog read and change. */
export type TaskDialogSourceView = TaskDialogDestination & { draft: TaskDraft; patchDraft: PatchTaskDraft }

/**
 * A create-mode dialog started from something else (a Clients conversation):
 * its own draft, its lines above and below the fields, and its own create
 * door. The fields, pickers and rules stay the dialog's.
 */
export type TaskDialogSource = {
  /** Keeps this source's unsent draft apart from a plain new ticket's. */
  draftScope: string
  header: (view: TaskDialogSourceView) => ReactNode
  footer: (view: TaskDialogSourceView) => ReactNode
  submit: (create: CreateTaskInput) => Promise<TaskRecord>
}

type CreateInput = {
  draft: TaskDraft
  destination: TaskDialogDestination
  /** Set when the draft is an epic: an epic is created into no sprint. */
  draftIsEpic: boolean
  iterationId?: string
  source?: TaskDialogSource
  t: TFunction<'projects'>
  onCreated?: (task: TaskRecord) => void
  onDone: () => void
  setAttempted: (value: boolean) => void
  setError: (value: string | null) => void
  setFieldRefusal: (value: TaskHierarchyRefusal | null) => void
}

/** The ticket dialog's create: one body for every door, sent through the source's door when it has one. */
export const useTaskDialogCreate = () => {
  const createTask = useCreateTask()
  const submitting = useRef(false)
  // A source's own door is not the create mutation, so its wait is held here.
  const [sourcePending, setSourcePending] = useState(false)
  const submit = async (input: CreateInput) => {
    if (submitting.current) return
    const { draft, destination, t } = input
    input.setAttempted(true)
    input.setError(null)
    input.setFieldRefusal(null)
    const title = draft.title.trim()
    if (!title) return
    const purpose = draft.purpose.trim()
    const detail = draft.detail.trim()
    const pendingAttachmentIds = draft.pendingAttachmentIds ?? []
    let created: TaskRecord
    submitting.current = true
    try {
      const create: CreateTaskInput = {
        title,
        purpose: purpose || undefined,
        detail: detail || undefined,
        projectId: destination.projectId ?? undefined,
        // Only meaningful together with the project it belongs to.
        ...(destination.projectId && destination.boardId ? { boardId: destination.boardId } : {}),
        // An epic is created into no sprint (H8): the board's active one stays behind.
        iterationId: input.draftIsEpic ? undefined : input.iterationId || undefined,
        priority: draft.priority,
        dueDate: fromDateInputValue(draft.due),
        assigneeUserId: draft.assignee?.kind === 'user' ? draft.assignee.id : undefined,
        assigneeAgentId: draft.assignee?.kind === 'agent' ? draft.assignee.id : undefined,
        ...(draft.labelIds.length > 0 ? { labelIds: draft.labelIds } : {}),
        ...(draft.typeId ? { typeId: draft.typeId } : {}),
        ...(draft.parentTaskId ? { parentTaskId: draft.parentTaskId } : {}),
        ...(pendingAttachmentIds.length > 0 ? { attachmentIds: pendingAttachmentIds } : {}),
      }
      // Created first, then announced: an optional call short-circuits its
      // arguments, so awaiting the create inside `onCreated?.(…)` never
      // created anything for a caller with no `onCreated`.
      if (input.source) {
        setSourcePending(true)
        try { created = await input.source.submit(create) } finally { setSourcePending(false) }
      } else created = await createTask.mutateAsync(create)
    } catch (cause) {
      const refusal = taskHierarchyRefusal(cause, t)
      if (refusal?.field === 'typeId' || refusal?.field === 'parentTaskId') input.setFieldRefusal(refusal)
      else if (!input.source && taskCreationUnconfirmed(cause)) input.setError(t('taskDialog.createUnconfirmed'))
      else input.setError(refusal?.message ?? taskAssignmentError(cause, t)
        ?? formErrorMessage(cause, t('taskDialog.unknownError')))
      return
    } finally {
      submitting.current = false
    }
    // A failure in the caller's follow-up cannot undo a confirmed create.
    try { input.onCreated?.(created) } finally { input.onDone() }
  }
  return { submit, isPending: createTask.isPending || sourcePending }
}
