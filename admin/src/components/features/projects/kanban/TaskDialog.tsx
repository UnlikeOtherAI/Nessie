import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { useTabParam } from '../../../../navigation/useTabParam'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import { useTicketDestination } from '../../../../facades/boards/ticket-destination-hooks'
import {
  type CreateTaskInput,
  type TaskRecord,
  type UpdateTaskInput,
  useAssignTask,
  useCreateTask,
  useMoveTask,
  useTransitionTask,
  useUpdateTask,
} from '../../../../facades/tasks/hooks'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { isArchivedStatus } from './kanban-config'
import { TaskDialogActions } from './TaskDialogActions'
import { TaskDialogMeta } from './TaskDialogMeta'
import { TaskAttachmentsSection } from './TaskAttachmentsSection'
import { TaskCommentsSection } from './TaskCommentsSection'
import { TaskDescriptionField } from './TaskDescriptionField'
import { TaskDocuments } from './TaskDocuments'
import { TaskChecklistTab } from './TaskChecklistTab'
import { TaskEpicChildrenSection } from './TaskEpicChildrenSection'
import { useTaskDialogHierarchy } from './useTaskDialogHierarchy'
import { taskHierarchyRefusal, type TaskHierarchyRefusal } from './task-hierarchy-errors'
import { taskAssignmentError } from './task-assignment-errors'
import type { TaskDraft } from './task-dialog-draft'
import { fromDateInputValue, toDateInputValue } from './task-meta'
import { changedFieldValues, fieldValuesPatch, sameIds } from './task-edit-patch'
import { TabBar } from '../../../primitives/TabBar'

type TaskDialogTab = 'details' | 'checklist'
const TASK_DIALOG_TABS: readonly TaskDialogTab[] = ['details', 'checklist']

type TaskDialogProps = {
  open: boolean
  onClose: () => void
  // When set, the dialog edits this task; otherwise it creates a new one.
  task?: TaskRecord | null
  // Create-mode context: pin the new task to a project / board / iteration.
  // Without a project the dialog asks where the ticket goes (project, then
  // board) and remembers the answer — the Create menu's Ticket opens it so.
  projectId?: string
  // The board the card is created on. A board owns its tasks, so a card made
  // while looking at "Dev" belongs to Dev and appears on no other board.
  boardId?: string
  /** The card's current column when details opened from a board. */
  taskColumnId?: string | null
  iterationId?: string
  /** Create mode: the epic the new ticket goes in (*Add ticket*, the List view's `+`). */
  parentTaskId?: string
  /** Create mode: the ticket the server just made, before the dialog closes. */
  onCreated?: (task: TaskRecord) => void
}

export const TaskDialog = ({
  open,
  onClose,
  task,
  projectId,
  boardId,
  taskColumnId,
  iterationId,
  parentTaskId,
  onCreated,
}: TaskDialogProps) => {
  const { t } = useTranslation('projects')
  const isEdit = Boolean(task)
  const location = useLocation()
  const pickDestination = !task && !projectId
  const destination = useTicketDestination(open && pickDestination)
  const createTask = useCreateTask()
  const moveTask = useMoveTask()
  const updateTask = useUpdateTask()
  const assignTask = useAssignTask()
  const transition = useTransitionTask()

  // Custom fields belong to the project, which for an existing task is the
  // task's own and for a new one the project the dialog was opened in — or,
  // opened from nowhere, the project it was told to put the ticket in.
  const fieldsProjectId = task?.projectId ?? projectId ?? (pickDestination ? destination.projectId : null)
  // The board a ticket's labels live on and a create lands on: an existing
  // ticket's own (null is the default board, as on the server), else the board
  // the dialog was opened on or told to use.
  const homeBoardId = task ? task.boardId : pickDestination ? destination.boardId : boardId ?? null

  const titleRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  // An epic's *Add ticket*: this dialog steps to a new ticket of the epic and
  // back, one modal at a time (a Flow step, never a stacked modal).
  const [addingToEpic, setAddingToEpic] = useState(false)
  // An epic rule's refusal, worded beside the field it is about (Type, Epic).
  const [fieldRefusal, setFieldRefusal] = useState<TaskHierarchyRefusal | null>(null)
  const [dialogTab, setDialogTab] = useTabParam(
    'taskTab',
    TASK_DIALOG_TABS,
    'details',
  )
  const resetDialogTabRef = useRef(setDialogTab)
  resetDialogTabRef.current = setDialogTab
  const hasExplicitTaskTab = TASK_DIALOG_TABS.some(
    (tab) => tab === new URLSearchParams(location.search).get('taskTab'),
  )

  // The task as it stands on the server (blank for a new one) — the draft's
  // baseline, so a dialog opened and closed untouched stores nothing.
  const baseline = useMemo<TaskDraft>(
    () => ({
      assignee: task?.assigneeAgentId
        ? { id: task.assigneeAgentId, kind: 'agent' }
        : task?.assigneeUserId
          ? { id: task.assigneeUserId, kind: 'user' }
          : null,
      columnId: taskColumnId ?? null,
      detail: task?.detail ?? '',
      due: toDateInputValue(task?.dueDate ?? null),
      fieldValues: task?.fieldValues ?? {},
      labelIds: task?.labels.map((label) => label.id) ?? [],
      typeId: task?.type?.id ?? null,
      parentTaskId: task ? task.parentTaskId : parentTaskId ?? null,
      pendingAttachmentIds: [],
      priority: task?.priority ?? 'medium',
      purpose: task?.purpose ?? '',
      title: task?.title ?? '',
    }),
    [parentTaskId, task, taskColumnId],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): a task draft is keyed by the task,
  // so dismissing this dialog — by Escape, the scrim or the close cross — keeps
  // the words instead of asking whether to discard them. A ticket whose
  // destination is chosen here keeps a draft of its own: one begun on a board
  // carries that board's labels, which mean nothing on another board. So does
  // a new ticket of an epic, which a plain *New task* must never reopen.
  const taskDraft = useDraft<TaskDraft>(
    open
      ? draftKey('task', task?.id ?? (pickDestination ? 'new-ticket' : parentTaskId ? `new-in:${parentTaskId}` : 'new'))
      : null,
    { initial: baseline },
  )
  const {
    assignee,
    columnId = taskColumnId ?? null,
    detail,
    due,
    fieldValues,
    // A draft stored before labels existed has no such key; the ticket's own
    // labels stand in, not an empty set that would clear them on save.
    labelIds = baseline.labelIds,
    // Likewise a draft stored before types existed: the ticket's own type.
    typeId = baseline.typeId,
    // And before epics: the ticket's own epic.
    parentTaskId: draftParentId = baseline.parentTaskId,
    pendingAttachmentIds = [],
    priority,
    purpose,
    title,
  } = taskDraft.draft
  const setDraft = taskDraft.setDraft
  const patchDraft = useCallback(
    (patch: Partial<TaskDraft>) => setDraft((current) => ({ ...current, ...patch })),
    [setDraft],
  )
  const hierarchy = useTaskDialogHierarchy({
    projectId: fieldsProjectId,
    homeBoardId,
    waitingForBoard: pickDestination && !destination.boardId,
    task,
    typeId,
  })

  // The draft hook seeds the fields (from its stored row, else the baseline)
  // whenever the key changes; opening only has to clear the last error.
  useEffect(() => {
    if (!open) return
    setError(null)
    setFieldRefusal(null)
    setAddingToEpic(false)
    // `taskTab=checklist` belongs to an existing task. A creation dialog has
    // no checklist yet, so a retained edit URL must not select its empty pane.
    if (!isEdit || !hasExplicitTaskTab) resetDialogTabRef.current('details')
  }, [hasExplicitTaskTab, isEdit, open, task?.id])

  const pending =
    createTask.isPending
    || updateTask.isPending
    || assignTask.isPending
    || moveTask.isPending
    || transition.isPending

  // Still gates the footer's own Close button; the shell's close paths are
  // gated by `dismissDisabled`.
  const handleClose = () => {
    if (pending) return
    onClose()
  }

  if (!open) return null
  if (addingToEpic && task) {
    return (
      <TaskDialog
        boardId={hierarchy.boardId ?? undefined}
        onClose={() => setAddingToEpic(false)}
        open
        parentTaskId={task.id}
        projectId={task.projectId ?? undefined}
      />
    )
  }

  const archived = task ? isArchivedStatus(task.status) : false
  // The server decides; a viewer outside the project reads the ticket only.
  const canEdit = task ? task.viewerCanEdit : true
  // A chosen destination must be known in full, or the ticket would land on
  // the default board rather than the one the dialog shows.
  const canSubmit = title.trim().length > 0 && !pending && (!pickDestination || destination.ready)

  const handleSubmit = async () => {
    setError(null)
    setFieldRefusal(null)
    const trimmedTitle = title.trim()
    if (!trimmedTitle) return
    const trimmedPurpose = purpose.trim()
    const trimmedDetail = detail.trim()
    try {
      const assigneeUserId = assignee?.kind === 'user' ? assignee.id : null
      const assigneeAgentId = assignee?.kind === 'agent' ? assignee.id : null
      if (isEdit && task) {
        // `labelIds` rides only when it changed: it is a replace-set, and
        // sending an untouched one would undo a label a colleague just added.
        const update: UpdateTaskInput = {
          id: task.id,
          title: trimmedTitle,
          purpose: trimmedPurpose || null,
          detail: trimmedDetail || null,
          priority,
          dueDate: fromDateInputValue(due),
          ...(changedFieldValues(task.fieldValues ?? {}, fieldValues)
            ? { fieldValues: fieldValuesPatch(task.fieldValues ?? {}, fieldValues) }
            : {}),
          ...(sameIds(baseline.labelIds, labelIds) ? {} : { labelIds }),
          ...(typeId === baseline.typeId ? {} : { typeId }),
          ...(draftParentId === baseline.parentTaskId ? {} : { parentTaskId: draftParentId }),
        }
        await updateTask.mutateAsync(update)
        const changed =
          (task.assigneeUserId ?? null) !== assigneeUserId ||
          (task.assigneeAgentId ?? null) !== assigneeAgentId
        if (changed) {
          await assignTask.mutateAsync({ id: task.id, assigneeUserId, assigneeAgentId })
        }
        if (columnId && columnId !== taskColumnId) {
          // A column is part of this edit draft, so an external/source-owned
          // rejection leaves every unsaved field in place for correction.
          await moveTask.mutateAsync({ id: task.id, columnId })
        }
      } else {
        const create: CreateTaskInput = {
          title: trimmedTitle,
          purpose: trimmedPurpose || undefined,
          detail: trimmedDetail || undefined,
          projectId: fieldsProjectId ?? undefined,
          // Only meaningful together with the project it belongs to.
          ...(fieldsProjectId && homeBoardId ? { boardId: homeBoardId } : {}),
          // An epic is created into no sprint (H8): the board's active one stays behind.
          iterationId: hierarchy.draftIsEpic ? undefined : iterationId || undefined,
          priority,
          dueDate: fromDateInputValue(due),
          assigneeUserId: assigneeUserId ?? undefined,
          assigneeAgentId: assigneeAgentId ?? undefined,
          ...(labelIds.length > 0 ? { labelIds } : {}),
          ...(typeId ? { typeId } : {}),
          ...(draftParentId ? { parentTaskId: draftParentId } : {}),
          ...(pendingAttachmentIds.length > 0 ? { attachmentIds: pendingAttachmentIds } : {}),
        }
        // Created first, then announced: an optional call short-circuits its
        // arguments, so awaiting the create inside `onCreated?.(…)` never
        // created anything for a caller with no `onCreated` — the board's New
        // task and Add ticket.
        const created = await createTask.mutateAsync(create)
        onCreated?.(created)
      }
      taskDraft.clear()
      onClose()
    } catch (cause) {
      const refusal = taskHierarchyRefusal(cause, t)
      if (refusal?.field === 'typeId' || refusal?.field === 'parentTaskId') setFieldRefusal(refusal)
      else setError(refusal?.message ?? taskAssignmentError(cause, t) ?? formErrorMessage(cause, t('taskDialog.unknownError')))
    }
  }

  const handleStatus = async (status: TaskRecord['status']) => {
    if (!task) return
    setError(null)
    try {
      await transition.mutateAsync({ id: task.id, status })
      onClose()
    } catch (cause) {
      setError(formErrorMessage(cause, t('taskDialog.updateStatusError')))
    }
  }

  const handleUnarchive = async () => {
    if (!task) return
    setError(null)
    try {
      await updateTask.mutateAsync({ id: task.id, archivedAt: null })
      onClose()
    } catch (cause) {
      setError(formErrorMessage(cause, t('taskDialog.unarchiveError')))
    }
  }

  return (
    // `dismissDisabled` reproduces the pending gate the old `handleClose` held:
    // scrim, Escape and the close cross all refuse while a mutation is in flight.
    <Dialog
      dismissDisabled={pending}
      initialFocusRef={titleRef}
      onClose={onClose}
      open={open}
      size="xl"
      title={isEdit ? t('taskDialog.details') : t('taskDialog.newTask')}
    >
      {task?.externalLink ? (
        <Notice className="mb-4" size="sm" tone="info">
          {t('taskDialog.linkedTo', { provider: PROVIDER_LABEL[task.externalLink.provider] })}{' '}
          <a
            className="underline"
            href={task.externalLink.externalUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            {task.externalLink.externalKey}
          </a>
          {task.externalLink.remoteStateName
            ? ` · ${task.externalLink.remoteStateName}`
            : ''}
          {task.externalLink.writeMode === 'read_only'
            ? ` · ${t('taskDialog.readOnlySource', { provider: PROVIDER_LABEL[task.externalLink.provider] })}`
            : ''}
        </Notice>
      ) : null}

      {isEdit && task ? (
        <div className="mb-5">
          <TabBar<TaskDialogTab>
            ariaLabel={t('taskDialog.sections')}
            items={[{ label: t('taskDialog.detailsTab'), value: 'details' }, { label: t('taskDialog.checklistTab'), value: 'checklist' }]}
            onChange={setDialogTab}
            value={dialogTab}
          />
        </div>
      ) : null}

      {isEdit && task && dialogTab === 'checklist' ? <TaskChecklistTab taskId={task.id} /> : null}

      <form
        className={dialogTab === 'checklist' ? 'hidden' : 'task-dialog-form'}
        onSubmit={(event) => {
          event.preventDefault()
          if (canSubmit) void handleSubmit()
        }}
      >
        {/* Three groups: DOM order is the phone order (short controls, then
            long content), grid placement is the desktop layout — ui.md §5.2. */}
        <div className="task-dialog-head">
          <FormField label={t('taskDialog.title')} required>
            <Input
              autoComplete="off"
              onChange={(event) => patchDraft({ title: event.target.value })}
              placeholder={t('taskDialog.titlePlaceholder')}
              ref={titleRef}
              value={title}
            />
          </FormField>

          <FormField label={t('taskDialog.excerpt')}>
            <Textarea
              onChange={(event) => patchDraft({ purpose: event.target.value })}
              placeholder={t('taskDialog.excerptPlaceholder')}
              rows={2}
              value={purpose}
            />
          </FormField>
        </div>

        <TaskDialogMeta
          archived={archived}
          boardId={boardId}
          canEdit={canEdit}
          columnId={columnId}
          destination={destination}
          draft={{ assignee, due, fieldValues, labelIds, parentTaskId: draftParentId, priority, typeId }}
          fieldsProjectId={fieldsProjectId}
          fieldRefusal={fieldRefusal}
          hierarchy={hierarchy}
          homeBoardId={homeBoardId}
          isEdit={isEdit}
          onLeave={onClose}
          patchDraft={patchDraft}
          pending={pending}
          pickDestination={pickDestination}
          task={task}
          taskColumnId={taskColumnId}
        />

        <div className="task-dialog-body">
          <TaskDescriptionField
            canEdit={canEdit}
            createMode={!isEdit}
            key={task?.id ?? 'new'}
            onChange={(markdown) => patchDraft({ detail: markdown })}
            onPendingAttachment={(attachmentId) =>
              setDraft((current) => ({
                ...current,
                pendingAttachmentIds: [...(current.pendingAttachmentIds ?? []), attachmentId],
              }))
            }
            taskId={task?.id}
            value={detail}
          />
          {isEdit && task ? (
            <>
              <TaskDocuments canEdit={canEdit} projectId={task.projectId} taskId={task.id} />
              {task.type?.role === 'epic' ? (
                <TaskEpicChildrenSection
                  boardId={hierarchy.boardId}
                  canEdit={canEdit}
                  epicId={task.id}
                  onAddTicket={() => setAddingToEpic(true)}
                  progress={hierarchy.progress}
                  projectId={task.projectId}
                />
              ) : null}
              <TaskAttachmentsSection canEdit={canEdit} taskId={task.id} />
              <TaskCommentsSection
                canComment={canEdit}
                externalLink={task.externalLink}
                projectId={task.projectId}
                taskId={task.id}
              />
            </>
          ) : null}
        </div>

        {/*
          One banner for four mutations (save, column move, status transition,
          unarchive),
          so it belongs to the form rather than to a field — no `aria-invalid`
          target exists. `role="alert"` is the whole delta: each of the three
          catch blocks clears the message before its await and writes it only
          on failure, so it announces once per rejected action.
        */}
        {error ? (
          <Notice role="alert" size="sm" tone="danger">
            {error}
          </Notice>
        ) : null}

        <TaskDialogActions
          archived={archived}
          canSubmit={canSubmit}
          onCancel={() => setCancelConfirmOpen(true)}
          onClose={handleClose}
          onRestore={() => void handleStatus('inbox')}
          onUnarchive={() => void handleUnarchive()}
          task={isEdit ? task : null}
        />
      </form>

      <ConfirmDialog
        body={t('taskDialog.cancelBody')}
        confirmLabel={t('taskDialog.cancelTask')}
        destructive
        onCancel={() => setCancelConfirmOpen(false)}
        onConfirm={() => {
          setCancelConfirmOpen(false)
          void handleStatus('cancelled')
        }}
        open={cancelConfirmOpen}
        title={task
          ? t('taskDialog.cancelNamed', { title: task.title ?? task.purpose ?? t('taskDialog.thisTask') })
          : t('taskDialog.cancelThisTask')}
      />
    </Dialog>
  )
}
