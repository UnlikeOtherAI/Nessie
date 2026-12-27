import { LiveVerificationPanel } from '../../ticket-work/LiveVerificationPanel'
import './task-dialog.css'
import { useProjects } from '../../../../facades/projects/hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useLocation } from 'react-router-dom'
import { Notice } from '../../../primitives/Notice'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import { Input, Textarea } from '../../../shared/FormControls'
import { useTabParam } from '../../../../navigation/useTabParam'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useTicketDestination } from '../../../../facades/boards/ticket-destination-hooks'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { type TaskRecord, usePresentedTask, useTransitionTask, useUpdateTask } from '../../../../facades/tasks/hooks'
import { draftKey, useDraft } from '../../../../hooks/useDraft'
import { SaveStatus } from '../../../shared/SaveStatus'
import { isArchivedStatus } from './kanban-config'
import { TaskDialogActions } from './TaskDialogActions'
import { TaskDialogMeta } from './TaskDialogMeta'
import { TaskAttachmentsSection } from './TaskAttachmentsSection'
import { TaskCommentsSection } from './TaskCommentsSection'
import { TaskDescriptionField } from './TaskDescriptionField'
import { TaskDocuments } from './TaskDocuments'
import { PlannedEvents } from '../../calendar/PlannedEvents'
import { RelatedPanel } from '../../../shared/RelatedPanel'
import { TaskClientConversationLine } from './TaskClientConversationLine'
import { TaskChecklistTab } from './TaskChecklistTab'
import { TaskEvalsSection } from './TaskEvalsSection'
import { TaskActivityTab } from './TaskActivityTab'
import { TaskEpicChildrenSection } from './TaskEpicChildrenSection'
import { TaskDependenciesSection } from './TaskDependenciesSection'
import { useTaskDialogHierarchy } from './useTaskDialogHierarchy'
import type { TaskHierarchyRefusal } from './task-hierarchy-errors'
import { displayedTaskAssignee, taskCreateDraftScope, type TaskDraft } from './task-dialog-draft'
import { toDateInputValue } from './task-meta'
import { useTaskDialogCreate, type TaskDialogSource } from './useTaskDialogCreate'
import { useTaskDialogAutosave } from './useTaskDialogAutosave'
import { TabBar } from '../../../primitives/TabBar'

type TaskDialogTab = 'activity' | 'checklist' | 'details'
const TASK_DIALOG_TABS: readonly TaskDialogTab[] = ['details', 'checklist', 'activity']

type TaskDialogProps = {
  readOnly?: boolean
  open: boolean
  onClose: () => void
  // When set, the dialog edits this task; otherwise it creates a new one.
  task?: TaskRecord | null
  /** An open route or conversation already owns this ticket's fresh access check. */
  detailQuery?: ReturnType<typeof usePresentedTask>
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
  /** Create mode: started from something else, which seeds and sends it. */
  source?: TaskDialogSource
}

export const TaskDialog = (props: TaskDialogProps) =>
  <TaskDialogEditor key={props.task?.id ?? 'new'} {...props} />

const TaskDialogEditor = ({
  readOnly = false,
  open,
  onClose,
  task,
  detailQuery,
  projectId,
  boardId,
  taskColumnId,
  iterationId,
  parentTaskId,
  onCreated,
  source,
}: TaskDialogProps) => {
  const { t } = useTranslation('projects')
  const { data: projects = [] } = useProjects(open)
  const isEdit = Boolean(task)
  const location = useLocation()
  const pickDestination = !task && !projectId
  const destination = useTicketDestination(open && pickDestination)
  const createTask = useTaskDialogCreate()
  // Unarchive only: an open ticket's fields save through `useTaskDialogAutosave`.
  const updateTask = useUpdateTask()
  const transition = useTransitionTask()

  // Custom fields belong to the project, which for an existing task is the
  // task's own and for a new one the project the dialog was opened in — or,
  // opened from nowhere, the project it was told to put the ticket in.
  const fieldsProjectId = task?.projectId ?? projectId ?? (pickDestination ? destination.projectId : null)
  // The board a ticket's labels live on and a create lands on: an existing
  // ticket's own (null is the default board, as on the server), else the board
  // the dialog was opened on or told to use.
  const homeBoardId = task ? task.boardId : pickDestination ? destination.boardId : boardId ?? null
  const { data: homeBoards = [] } = useProjectBoards(open ? fieldsProjectId ?? undefined : undefined)
  const sourceManaged = homeBoards.some(board => board.id === homeBoardId && board.managedSourceId)

  const titleRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  // An epic's *Add ticket*: this dialog steps to a new ticket of the epic and
  // back, one modal at a time (a Flow step, never a stacked modal).
  const [addingToEpic, setAddingToEpic] = useState(false)
  // An epic rule's refusal, worded beside the field it is about (Type, Epic).
  const [fieldRefusal, setFieldRefusal] = useState<TaskHierarchyRefusal | null>(null)
  const [attemptedCreate, setAttemptedCreate] = useState(false)
  const [descriptionUploads, setDescriptionUploads] = useState(0)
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

  // Drafts (docs/navigation/overview.md → "Drafts"): a new ticket's draft is
  // kept, so dismissing this dialog — by Escape, the scrim or the close cross —
  // keeps the words instead of asking whether to discard them. Each project /
  // board keeps its own slot so an unfinished draft (and board-specific labels
  // or type) never bleeds into another project or board; `+ Create new →
  // Ticket` uses `new:global`, an epic's *Add ticket* uses `new-in:<epicId>`,
  // and an open ticket keeps none because each field saves as it is finished.
  const taskDraft = useDraft<TaskDraft>(
    open && !task
      ? draftKey('task', taskCreateDraftScope({
          boardId,
          parentTaskId,
          projectId,
          sourceDraftScope: source?.draftScope,
        }))
      : null,
    { initial: baseline },
  )
  const {
    assignee: storedAssignee,
    assigneeTouched,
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
  const assignee = displayedTaskAssignee(task?.assigneeDelegated === true, baseline.assignee,
    { assignee: storedAssignee, assigneeTouched })
  const setDraft = taskDraft.setDraft
  const patchDraft = useCallback(
    (patch: Partial<TaskDraft>) => setDraft((current) => ({ ...current, ...patch })),
    [setDraft],
  )
  const autosave = useTaskDialogAutosave({ draft: taskDraft.draft, patchDraft,
    task: readOnly ? null : task, taskColumnId })
  // An open ticket starts from what it holds each time it is opened.
  const { reset: resetAutosave } = autosave
  const openedRef = useRef({ baseline, taskColumnId })
  openedRef.current = { baseline, taskColumnId }
  useEffect(() => {
    if (!open || !task?.id) return
    setDraft(openedRef.current.baseline)
    resetAutosave(openedRef.current.baseline, openedRef.current.taskColumnId ?? null)
  }, [open, resetAutosave, setDraft, task?.id])
  const ownDetail = usePresentedTask(open && !detailQuery ? task?.id : undefined)
  const presentation = detailQuery ?? ownDetail
  const record = !presentation.isError && presentation.data?.id === task?.id ? presentation.data : undefined
  const hierarchy = useTaskDialogHierarchy({
    enabled: open,
    projectId: fieldsProjectId,
    homeBoardId,
    waitingForBoard: pickDestination && !destination.boardId,
    task: record,
    typeId,
  })

  // The draft hook seeds the fields (from its stored row, else the baseline)
  // whenever the key changes; opening only has to clear the last error.
  useEffect(() => {
    if (!open) return
    setError(null)
    setFieldRefusal(null)
    setAttemptedCreate(false)
    setAddingToEpic(false)
    // `taskTab=checklist` and `taskTab=activity` belong to an existing task. A
    // creation dialog has no checklist and no history yet, so a retained edit
    // URL must not select their empty panes.
    if (!isEdit || !hasExplicitTaskTab) resetDialogTabRef.current('details')
  }, [hasExplicitTaskTab, isEdit, open, task?.id])

  // A field's own save never holds the dialog: it carries on after Close.
  const pending = createTask.isPending || updateTask.isPending || transition.isPending
  const waitingToCreate = !isEdit && descriptionUploads > 0

  // Still gates the footer's own Close button; the shell's close paths are
  // gated by `dismissDisabled`. What was typed and not yet sent goes first.
  const handleClose = () => {
    if (pending) return
    autosave.finish()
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
  const canEdit = !readOnly && (task ? task.viewerCanEdit : true)
    && !projects.find((project) => project.id === fieldsProjectId)?.archivedAt
  // A chosen destination must be known in full, or the ticket would land on
  // the default board rather than the one the dialog shows.
  const canSubmit = canEdit && !pending && !waitingToCreate && (!pickDestination || destination.ready)

  /** Creates the ticket. An open ticket has nothing to submit: Enter in its title saves the title. */
  const handleSubmit = () => createTask.submit({
    draft: { ...taskDraft.draft, assignee, labelIds, typeId, parentTaskId: draftParentId, pendingAttachmentIds },
    destination: { projectId: fieldsProjectId, boardId: homeBoardId },
    draftIsEpic: hierarchy.draftIsEpic, iterationId, source, t, onCreated,
    onDone: () => { taskDraft.clear(); onClose() },
    setAttempted: setAttemptedCreate, setError, setFieldRefusal,
  })
  const sourceView = source && !isEdit
    ? { projectId: fieldsProjectId, boardId: homeBoardId, draft: taskDraft.draft, patchDraft } : null

  const handleStatus = async (status: TaskRecord['status']) => {
    if (!task) return
    setError(null)
    try {
      await transition.mutateAsync({ id: task.id, status })
      onClose()
    } catch (cause) {
      setError(cause instanceof ApiClientError && cause.code === 'SOURCE_MANAGED_COLUMN_REQUIRED'
        ? t('linearBoards.moveHelp') : formErrorMessage(cause, t('taskDialog.updateStatusError')))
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
      description={task?.key ?? undefined}
      dismissDisabled={pending}
      initialFocusRef={titleRef}
      onClose={handleClose}
      open={open}
      size="xl"
      title={isEdit ? t('taskDialog.details') : t('taskDialog.newTask')}
    >
      {isEdit && task ? (
        <div className="mb-5">
          <TabBar<TaskDialogTab>
            ariaLabel={t('taskDialog.sections')}
            items={[
              { label: t('taskDialog.detailsTab'), value: 'details' },
              { label: t('taskDialog.checklistTab'), value: 'checklist' },
              { label: t('taskDialog.activityTab'), value: 'activity' },
            ]}
            onChange={setDialogTab}
            value={dialogTab}
          />
        </div>
      ) : null}

      {isEdit && task && dialogTab === 'checklist' ? <TaskChecklistTab readOnly={readOnly} taskId={task.id} /> : null}
      {isEdit && task && dialogTab === 'activity' ? <TaskActivityTab onLeave={handleClose} taskId={task.id} /> : null}

      {isEdit && task && dialogTab === 'details' ? <LiveVerificationPanel canCheck={canEdit} taskId={task.id} /> : null}
      {sourceView ? source?.header(sourceView) : null}

      <form
        className={dialogTab === 'details' ? 'task-dialog-form' : 'hidden'}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (!isEdit && canSubmit) void handleSubmit()
        }}
      >
        {/* Three groups: DOM order is the phone order (short controls, then
            long content), grid placement is the desktop layout — ui.md §5.2. */}
        <div className="task-dialog-head">
          <FormField
            error={isEdit && autosave.titleHeld ? t('taskDialog.titleRequired')
              : !isEdit && attemptedCreate && !title.trim() ? t('taskDialog.titleRequiredCreate') : undefined}
            label={t('taskDialog.title')}
            required
          >
            <Input
              autoComplete="off"
              readOnly={!canEdit}
              onBlur={isEdit ? autosave.commitTitle : undefined}
              onChange={(event) => patchDraft({ title: event.target.value })}
              onKeyDown={(event) => {
                if (!isEdit || event.key !== 'Enter') return
                event.preventDefault()
                autosave.commitTitle()
              }}
              placeholder={t('taskDialog.titlePlaceholder')}
              ref={titleRef}
              value={title}
            />
          </FormField>

          <FormField label={t('taskDialog.excerpt')}>
            <Textarea
              readOnly={!canEdit}
              onBlur={isEdit ? autosave.flush : undefined}
              onChange={(event) => (isEdit ? autosave.type : patchDraft)({ purpose: event.target.value })}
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
          fieldRefusal={isEdit ? autosave.fieldRefusal : fieldRefusal}
          hierarchy={hierarchy}
          homeBoardId={homeBoardId}
          isEdit={isEdit}
          onLeave={handleClose}
          patchDraft={isEdit ? autosave.change : patchDraft}
          pending={pending}
          pickDestination={pickDestination}
          task={task}
          taskColumnId={taskColumnId}
        />

        <div className="task-dialog-body">
          <TaskDescriptionField
            canEdit={canEdit}
            createMode={!isEdit}
            disabled={createTask.isPending}
            key={task?.id ?? 'new'}
            onChange={(markdown) => (isEdit ? autosave.type : patchDraft)({ detail: markdown })}
            onDone={isEdit ? autosave.flush : undefined}
            onPendingAttachment={(attachmentId) =>
              setDraft((current) => ({
                ...current,
                pendingAttachmentIds: [...(current.pendingAttachmentIds ?? []), attachmentId],
              }))
            }
            onUploadBatchChange={isEdit ? undefined : (delta) => setDescriptionUploads((count) => count + delta)}
            taskId={task?.id}
            uploadsPending={descriptionUploads > 0}
            value={detail}
          />
          {isEdit && task ? (
            <>
              <TaskEvalsSection canEdit={canEdit} projectId={task.projectId} taskId={task.id} />
              <TaskDependenciesSection boardId={hierarchy.boardId} canEdit={canEdit} task={task} />
              {record && !presentation.isFetching ? <TaskClientConversationLine task={record} /> : null}
              <PlannedEvents start={{ task: { id: task.id, title: task.title ?? '' }, title: task.title ?? '' }} thing={{ task: task.id }}
                within={task.projectId} />
              <TaskDocuments canEdit={canEdit} projectId={task.projectId} taskId={task.id} />
              <RelatedPanel groups={['ticket.presented_in']} seed={{ kind: 'ticket', id: task.id }} />
              {task.type?.role === 'epic' ? (
                <TaskEpicChildrenSection
                  boardId={hierarchy.boardId}
                  canEdit={canEdit}
                  epic={record ?? task}
                  onAddTicket={() => setAddingToEpic(true)}
                  progress={hierarchy.progress}
                  projectId={task.projectId}
                />
              ) : null}
              <TaskAttachmentsSection canEdit={canEdit} externalLink={task.externalLink} taskId={task.id} />
              <TaskCommentsSection
                canComment={canEdit}
                readOnly={!canEdit}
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
        {sourceView ? source?.footer(sourceView) : null}

        {error ? (
          <Notice role="alert" size="sm" tone="danger">
            {error}
          </Notice>
        ) : null}

        <TaskDialogActions
          readOnly={!canEdit}
          archived={archived}
          canChangeStatus={!sourceManaged}
          canSubmit={canSubmit}
          onCancel={() => setCancelConfirmOpen(true)}
          onClose={handleClose}
          onRestore={() => void handleStatus('inbox')}
          onUnarchive={() => void handleUnarchive()}
          saveStatus={isEdit ? (
            <SaveStatus error={autosave.status.error} onRetry={autosave.status.onRetry} state={autosave.status.state} />
          ) : null}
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
