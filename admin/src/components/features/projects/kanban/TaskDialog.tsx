import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import type { AgentVisibility } from '@nessie/schemas'
import { Notice } from '../../../primitives/Notice'
import { AssigneePicker, type AssigneeValue, type AssigneeOption } from '../../../shared/AssigneePicker'
import { RemotePersonPill } from './RemotePersonPill'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { Dialog } from '../../../shared/Dialog'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { FormField } from '../../../shared/FormField'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import { TaskFieldsSection } from './TaskFieldsSection'
import { useTaskFields } from '../../../../facades/task-fields/hooks'
import { Input, Textarea } from '../../../shared/FormControls'
import { useAgents } from '../../../../facades/agents/queries'
import { useTabParam } from '../../../../navigation/useTabParam'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { resolveHomeBoardId } from '../../../../facades/boards/resolve-home-board'
import { useTicketDestination } from '../../../../facades/boards/ticket-destination-hooks'
import {
  type CreateTaskInput,
  type TaskPriority,
  type TaskRecord,
  type UpdateTaskInput,
  useAssignTask,
  useCreateTask,
  useMoveTask,
  useTaskAssignees,
  useTransitionTask,
  useUpdateTask,
} from '../../../../facades/tasks/hooks'
import { draftKey, useDraft } from '../../../../navigation/useDraft'
import { isArchivedStatus } from './kanban-config'
import { TaskDialogActions } from './TaskDialogActions'
import { TaskAttachmentsSection } from './TaskAttachmentsSection'
import { TaskCommentsSection } from './TaskCommentsSection'
import { TaskDescriptionField } from './TaskDescriptionField'
import { TaskDestinationFields } from './TaskDestinationFields'
import { TaskDocuments } from './TaskDocuments'
import { TaskLabelsField } from './TaskLabelsField'
import { TaskPlacementField } from './TaskPlacementField'
import { TaskPriorityField } from './TaskPriorityField'
import { TaskChecklistTab } from './TaskChecklistTab'
import { fromDateInputValue, toDateInputValue } from './task-meta'
import { TabBar } from '../../../primitives/TabBar'
import { TicketWorkChip } from '../../ticket-work/TicketWorkChip'

// One unsent task, kept whole: partial field state is what a person loses when
// a dialog is dismissed, so it is what the draft has to hold.
type TaskDraft = {
  assignee: AssigneeValue
  columnId: string | null
  detail: string
  due: string
  fieldValues: Record<string, unknown>
  /** The ticket's labels, replace-set on save. */
  labelIds: string[]
  /** Create mode: images uploaded into the description before the ticket exists. */
  pendingAttachmentIds: string[]
  priority: TaskPriority
  purpose: string
  title: string
}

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
  /** Create mode: the ticket the server just made, before the dialog closes. */
  onCreated?: (task: TaskRecord) => void
}

/**
 * Only the fields that actually changed, with a cleared one sent as `null` so
 * the server's merge removes it. Sending the whole bag would overwrite a value
 * somebody else set while this dialog was open.
 */
const fieldValuesPatch = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): Record<string, unknown> => {
  const patch: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const next = after[key]
    if (JSON.stringify(next ?? null) === JSON.stringify(before[key] ?? null)) continue
    patch[key] = next ?? null
  }
  return patch
}

const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && [...left].sort().join(',') === [...right].sort().join(',')

const changedFieldValues = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean => Object.keys(fieldValuesPatch(before, after)).length > 0

export const TaskDialog = ({
  open,
  onClose,
  task,
  projectId,
  boardId,
  taskColumnId,
  iterationId,
  onCreated,
}: TaskDialogProps) => {
  const { t } = useTranslation('projects')
  const isEdit = Boolean(task)
  const location = useLocation()
  const pickDestination = !task && !projectId
  const destination = useTicketDestination(open && pickDestination)
  const { data: assignees = [] } = useTaskAssignees()
  const { data: agents = [] } = useAgents()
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
  const { data: fieldDefinitions = [] } = useTaskFields(fieldsProjectId ?? undefined)

  const titleRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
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
      pendingAttachmentIds: [],
      priority: task?.priority ?? 'medium',
      purpose: task?.purpose ?? '',
      title: task?.title ?? '',
    }),
    [task, taskColumnId],
  )

  // Drafts (docs/navigation/overview.md → "Drafts"): a task draft is keyed by the task,
  // so dismissing this dialog — by Escape, the scrim or the close cross — keeps
  // the words instead of asking whether to discard them. A ticket whose
  // destination is chosen here keeps a draft of its own: one begun on a board
  // carries that board's labels, which mean nothing on another board.
  const taskDraft = useDraft<TaskDraft>(
    open ? draftKey('task', task?.id ?? (pickDestination ? 'new-ticket' : 'new')) : null,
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
  // The project's boards answer which board a ticket's labels live on.
  const boardsQuery = useProjectBoards(fieldsProjectId ?? undefined)

  // Who the provider says is on it, when that is nobody Nessie knows. Hidden as
  // soon as the draft names somebody, because choosing a colleague is the
  // answer to it.
  const remoteAssignee =
    !assignee && task?.externalLink?.remoteAssigneeDisplay
      ? {
          displayName: task.externalLink.remoteAssigneeDisplay,
          provider: task.externalLink.provider,
        }
      : null

  const assigneeOptions = useMemo<AssigneeOption[]>(
    () => [
      ...assignees.map((user) => ({ id: user.id, name: user.displayName, kind: 'user' as const })),
      ...agents.map((agent) => ({
        agentVisibility: agent.visibility as AgentVisibility,
        id: agent.id,
        name: agent.name,
        kind: 'agent' as const,
      })),
    ],
    [assignees, agents],
  )

  // The draft hook seeds the fields (from its stored row, else the baseline)
  // whenever the key changes; opening only has to clear the last error.
  useEffect(() => {
    if (!open) return
    setError(null)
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

  const archived = task ? isArchivedStatus(task.status) : false
  // The server decides; a viewer outside the project reads the ticket only.
  const canEdit = task ? task.viewerCanEdit : true
  // A label belongs to a board: the ticket's own, or — for a ticket on no
  // board, and for a create from the backlog — the project's default board,
  // which is also where such a create lands. Null until the boards load.
  const labelsBoardId = fieldsProjectId && !boardsQuery.isPlaceholderData
    ? resolveHomeBoardId(boardsQuery.data, homeBoardId)
    : null
  const readOnlySourceName = task?.externalLink?.writeMode === 'read_only'
    ? PROVIDER_LABEL[task.externalLink.provider]
    : null
  // A chosen destination must be known in full, or the ticket would land on
  // the default board rather than the one the dialog shows.
  const canSubmit = title.trim().length > 0 && !pending && (!pickDestination || destination.ready)

  const handleSubmit = async () => {
    setError(null)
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
          iterationId: iterationId || undefined,
          priority,
          dueDate: fromDateInputValue(due),
          assigneeUserId: assigneeUserId ?? undefined,
          assigneeAgentId: assigneeAgentId ?? undefined,
          ...(labelIds.length > 0 ? { labelIds } : {}),
          ...(pendingAttachmentIds.length > 0 ? { attachmentIds: pendingAttachmentIds } : {}),
        }
        onCreated?.(await createTask.mutateAsync(create))
      }
      taskDraft.clear()
      onClose()
    } catch (cause) {
      setError(formErrorMessage(cause, t('taskDialog.unknownError')))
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

        <div className="task-dialog-meta">
          {/* Where the ticket goes decides everything after it: the board's
              labels and the project's fields. */}
          {pickDestination ? (
            <TaskDestinationFields
              boardId={destination.boardId}
              boards={destination.boards}
              boardsFailed={destination.boardsFailed}
              disabled={pending}
              onBoardChange={(nextBoardId) => {
                destination.selectBoard(nextBoardId)
                patchDraft({ labelIds: [] })
              }}
              onProjectChange={(nextProjectId) => {
                destination.selectProject(nextProjectId)
                patchDraft({ fieldValues: {}, labelIds: [] })
              }}
              projectId={destination.projectId}
              projects={destination.projects}
            />
          ) : null}

          {/* What an agent's work on this ticket is doing, for everyone who reads it. */}
          {isEdit && task ? <TicketWorkChip taskId={task.id} /> : null}

          <TaskPriorityField onChange={(value) => patchDraft({ priority: value })} value={priority} />

          <div className="grid gap-1.5">
            <FieldLabel htmlFor="task-assignee">{t('taskDialog.assignee')}</FieldLabel>
            <AssigneePicker
              id="task-assignee"
              onChange={(next) => patchDraft({ assignee: next })}
              options={assigneeOptions}
              value={assignee}
            />
            {remoteAssignee ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[color:var(--tx3)]">
                <RemotePersonPill
                  displayName={remoteAssignee.displayName}
                  provider={remoteAssignee.provider}
                />
                <span>
                  {t('taskDialog.remoteAssignee', { provider: PROVIDER_LABEL[remoteAssignee.provider] })}
                </span>
              </div>
            ) : null}
          </div>

          <FormField label={t('taskDialog.deadline')}>
            <Input onChange={(event) => patchDraft({ due: event.target.value })} type="date" value={due} />
          </FormField>

          {isEdit && task && !archived ? (
            <TaskPlacementField
              boardId={boardId}
              columnId={columnId}
              disabled={pending}
              onChange={(nextColumnId) => patchDraft({ columnId: nextColumnId })}
              projectId={fieldsProjectId}
              task={task}
              taskColumnId={taskColumnId}
            />
          ) : null}

          {fieldsProjectId ? (
            <TaskLabelsField
              boardId={labelsBoardId}
              disabled={!canEdit || pending}
              onChange={(next) => patchDraft({ labelIds: next })}
              onLeave={onClose}
              projectId={fieldsProjectId}
              readOnlySourceName={readOnlySourceName}
              taskLabels={task?.labels}
              value={labelIds}
            />
          ) : null}

          <TaskFieldsSection
            definitions={fieldDefinitions}
            manageHref={
              fieldsProjectId
                ? `/projects/${fieldsProjectId}/settings?section=fields`
                : undefined
            }
            onChange={(fieldId, value) =>
              patchDraft({ fieldValues: { ...fieldValues, [fieldId]: value } })
            }
            people={assignees}
            values={fieldValues}
          />
        </div>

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
