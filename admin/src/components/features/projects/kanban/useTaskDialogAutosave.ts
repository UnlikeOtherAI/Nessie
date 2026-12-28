import { ApiClientError } from '@nessie/client-core'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import {
  type TaskRecord,
  type UpdateTaskInput,
  useAssignTask,
  useMoveTask,
  useUpdateTask,
} from '../../../../facades/tasks/hooks'
import { type AutosaveState, useAutosave } from '../../../../hooks/useAutosave'
import type { SavedFields } from '../../../../hooks/usePatchQueue'
import { taskAssignmentError } from './task-assignment-errors'
import { taskAssignmentWasEdited, type PatchTaskDraft, type TaskDraft } from './task-dialog-draft'
import { changedFieldValues, fieldValuesPatch, sameIds } from './task-edit-patch'
import { taskHierarchyRefusal, type TaskHierarchyRefusal } from './task-hierarchy-errors'
import { fromDateInputValue } from './task-meta'

/** One change to a ticket, in the dialog's own terms. */
export type TaskFieldPatch = Partial<Omit<TaskDraft, 'pendingAttachmentIds'>>
type TaskFieldKey = keyof TaskFieldPatch

// What was typed stays when its save is refused, for Retry; a choice goes back to what the ticket holds.
const TYPED: readonly TaskFieldKey[] = ['detail', 'purpose', 'title']

/** The ticket update a change makes: only what differs from what the ticket holds. */
const updateOf = (id: string, held: TaskDraft, patch: TaskFieldPatch): UpdateTaskInput | null => {
  const update: UpdateTaskInput = { id }
  const title = patch.title?.trim()
  if (title && title !== held.title) update.title = title
  if (patch.purpose !== undefined && patch.purpose.trim() !== held.purpose) {
    update.purpose = patch.purpose.trim() || null
  }
  if (patch.detail !== undefined && patch.detail.trim() !== held.detail) update.detail = patch.detail.trim() || null
  if (patch.priority && patch.priority !== held.priority) update.priority = patch.priority
  if (patch.due !== undefined && patch.due !== held.due) update.dueDate = fromDateInputValue(patch.due)
  if (patch.fieldValues && changedFieldValues(held.fieldValues, patch.fieldValues)) {
    update.fieldValues = fieldValuesPatch(held.fieldValues, patch.fieldValues)
  }
  // A replace-set: sent only when its members changed, or a colleague's new label is undone.
  if (patch.labelIds && !sameIds(held.labelIds, patch.labelIds)) update.labelIds = patch.labelIds
  if (patch.typeId !== undefined && patch.typeId !== held.typeId) update.typeId = patch.typeId
  if (patch.parentTaskId !== undefined && patch.parentTaskId !== held.parentTaskId) {
    update.parentTaskId = patch.parentTaskId
  }
  return Object.keys(update).length > 1 ? update : null
}

/** What the ticket holds once an update lands, in the dialog's terms. */
const landed = (held: TaskDraft, update: UpdateTaskInput): TaskDraft => ({
  ...held,
  ...(update.title === undefined ? {} : { title: update.title }),
  ...(update.purpose === undefined ? {} : { purpose: update.purpose ?? '' }),
  ...(update.detail === undefined ? {} : { detail: update.detail ?? '' }),
  ...(update.priority === undefined ? {} : { priority: update.priority }),
  ...(update.fieldValues === undefined ? {} : { fieldValues: { ...held.fieldValues, ...update.fieldValues } }),
  ...(update.labelIds === undefined ? {} : { labelIds: update.labelIds }),
  ...(update.typeId === undefined ? {} : { typeId: update.typeId }),
  ...(update.parentTaskId === undefined ? {} : { parentTaskId: update.parentTaskId }),
})

/**
 * An open ticket saved field by field (docs/standards/design-system.md →
 * "Settings save as they change"): the title when it is left or Enter is
 * pressed, the summary, description and custom fields when typing rests, and
 * every choice — type, epic, priority, assignee, deadline, column, labels — as
 * it is made. Each goes through the writer that owns it (update, assign,
 * move), measured against what the ticket holds so an untouched value is never
 * sent over a colleague's. A refusal is said where it belongs — an epic rule on
 * Type or Epic, anything else on the dialog's save line — and a refused choice
 * goes back to what the ticket holds. An empty title is held, with its rule on
 * the field.
 */
export const useTaskDialogAutosave = ({ draft, patchDraft, task, taskColumnId }: {
  draft: TaskDraft
  patchDraft: PatchTaskDraft
  /** The ticket being edited; absent while one is created, when nothing saves until Create. */
  task: TaskRecord | null | undefined
  taskColumnId: string | null | undefined
}) => {
  const { t } = useTranslation('projects')
  const { mutateAsync: updateTask } = useUpdateTask()
  const { mutateAsync: assignTask } = useAssignTask()
  const { mutateAsync: moveTask } = useMoveTask()
  const latest = useRef({ draft, task, taskColumnId })
  latest.current = { draft, task, taskColumnId }
  // What the ticket holds, as far as this dialog knows: the ticket as it was
  // opened, then every change that landed.
  const held = useRef<TaskDraft>(draft)
  const heldDelegated = useRef<boolean>(Boolean(task?.assigneeDelegated))
  const placedIn = useRef<string | null>(taskColumnId ?? null)
  const [failed, setFailed] = useState<TaskFieldPatch | null>(null)
  const savingTicket = useRef<string | null>(null)
  const [fieldRefusal, setFieldRefusal] = useState<TaskHierarchyRefusal | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [titleHeld, setTitleHeld] = useState(false)

  const send = async (patch: TaskFieldPatch, saved: SavedFields<TaskFieldPatch>) => {
    const current = latest.current.task
    if (!current) return false
    savingTicket.current = current.id
    // The queue tracks this request. Retry also owns fields refused in earlier
    // requests, until a later edit to that same field lands or reverts it.
    const acknowledge = (...fields: TaskFieldKey[]) => {
      saved(...fields)
      setFailed(previous => {
        if (!previous || !fields.some(field => field in previous)) return previous
        const remaining = { ...previous }
        for (const field of fields) delete remaining[field]
        return Object.keys(remaining).length ? remaining : null
      })
    }
    const { columnId, assignee, assigneeTouched, ...edits } = patch
    const update = updateOf(current.id, held.current, edits)
    let sent = false
    if (update) {
      await updateTask(update)
      sent = true
      held.current = landed(held.current, update)
      if (patch.due !== undefined) held.current = { ...held.current, due: patch.due }
    }
    acknowledge(...Object.keys(edits) as TaskFieldKey[])
    if (assignee !== undefined) {
      const next = {
        assigneeAgentId: assignee?.kind === 'agent' ? assignee.id : null,
        assigneeUserId: assignee?.kind === 'user' ? assignee.id : null,
      }
      const acknowledged = {
        assigneeDelegated: heldDelegated.current,
        assigneeAgentId: held.current.assignee?.kind === 'agent' ? held.current.assignee.id : null,
        assigneeUserId: held.current.assignee?.kind === 'user' ? held.current.assignee.id : null,
      }
      if (taskAssignmentWasEdited(acknowledged, assigneeTouched, next)) {
        await assignTask({ id: current.id, ...next })
        sent = true
        held.current = { ...held.current, assignee }
        heldDelegated.current = false
      }
      acknowledge('assignee', 'assigneeTouched')
    }
    if (columnId && columnId !== placedIn.current) {
      await moveTask({ columnId, id: current.id })
      sent = true
      placedIn.current = columnId
      held.current = { ...held.current, columnId }
    }
    if (columnId !== undefined) acknowledge('columnId')
    return sent
  }

  const autosave = useAutosave<TaskFieldPatch>(send, (patch, error) => {
    if (savingTicket.current !== latest.current.task?.id) return
    const fields = Object.keys(patch) as TaskFieldKey[]
    const refusal = taskHierarchyRefusal(error, t)
    if (refusal?.field === 'typeId' || refusal?.field === 'parentTaskId') {
      setFieldRefusal(refusal)
      // The hierarchy choice needs correcting on its field. Keep other
      // unsaved edits from this batch available separately on the save line.
      setFailed(previous => {
        const remaining = { ...previous, ...patch }
        delete remaining.typeId
        delete remaining.parentTaskId
        return Object.keys(remaining).length ? remaining : null
      })
      setMessage(null)
    } else {
      setFailed(previous => ({ ...previous, ...patch }))
      setMessage(refusal?.message
        ?? (error instanceof ApiClientError && error.code === 'SOURCE_MANAGED_COLUMN_REQUIRED'
          ? t('linearBoards.moveHelp') : null)
        ?? taskAssignmentError(error, t)
        ?? formErrorMessage(error, t('taskDialog.unknownError')))
    }
    const back: Partial<TaskDraft> = {}
    for (const field of fields) {
      if (field === 'assigneeTouched' || TYPED.includes(field)) continue
      Object.assign(back, { [field]: held.current[field] })
    }
    if (Object.keys(back).length > 0) patchDraft(back)
  })
  const { flush, save, saveAfterRest } = autosave

  const commit = (patch: TaskFieldPatch) => {
    if (!latest.current.task) return
    if ('typeId' in patch || 'parentTaskId' in patch) setFieldRefusal(null)
    const next = { ...patch }
    if (next.title !== undefined) {
      const empty = !next.title.trim()
      setTitleHeld(empty)
      if (empty) delete next.title
    }
    if (Object.keys(next).length > 0) save(next)
  }

  const commitTitle = () => {
    const title = latest.current.draft.title
    // A blur of the unchanged title should never replace Retry with Saving…
    // or intercept a click on it. A queued edit can still need undoing.
    if (autosave.state !== 'saving' && title.trim() === held.current.title && failed?.title === undefined) {
      setTitleHeld(false)
      return
    }
    commit({ title })
  }

  /** A choice: drawn at once and saved now. Custom fields may be typed, so they wait for a rest. */
  const change: PatchTaskDraft = (patch) => {
    patchDraft(patch)
    if (!latest.current.task) return
    const { fieldValues, ...choices } = patch
    if (fieldValues) saveAfterRest({ fieldValues })
    if (Object.keys(choices).length > 0) commit(choices)
  }

  /** Typed text: drawn at once, saved when typing rests or the field is left. */
  const type = (patch: Pick<TaskFieldPatch, 'detail' | 'purpose'>) => {
    patchDraft(patch)
    if (latest.current.task) saveAfterRest(patch)
  }

  /** The dialog is closing: the title as it stands, and whatever is waiting, go now. */
  const finish = () => {
    if (!latest.current.task) return
    commitTitle()
    flush()
  }

  /** Opening (another) ticket: what it holds is the dialog's starting point again. */
  const reset = useCallback((opened: TaskDraft, column: string | null) => {
    held.current = opened
    heldDelegated.current = Boolean(latest.current.task?.assigneeDelegated)
    placedIn.current = column
    savingTicket.current = null
    setFailed(null)
    setFieldRefusal(null)
    setMessage(null)
    setTitleHeld(false)
  }, [])

  const retry = () => {
    if (!failed) return
    const patch = { ...failed }
    // Choices were rolled back on refusal. Retry the choice the person made,
    // and keep any edits they have since made in text fields.
    for (const field of TYPED) {
      if (field in patch) Object.assign(patch, { [field]: latest.current.draft[field] })
    }
    patchDraft(patch)
    commit(patch)
  }

  // Field-specific refusals are already explained next to Type or Epic.
  const state: AutosaveState = autosave.state === 'saving' ? 'saving' : failed ? 'failed'
    : fieldRefusal || autosave.state === 'failed' ? 'idle' : autosave.state
  return {
    change,
    commitTitle,
    fieldRefusal,
    finish,
    flush,
    reset,
    status: { error: message, onRetry: retry, state },
    titleHeld,
    type,
  }
}
