import { userDisplayLabel } from '../../../../lib/user-display-label'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentVisibility } from '@nessie/schemas'
import { AssigneePicker, type AssigneeOption, type AssigneeValue } from '../../../shared/AssigneePicker'
import { DelegatedTicketIdentity, delegatedTicketName } from '../../../shared/DelegatedTicketIdentity'
import { Icon } from '../../../primitives/icons'
import { FieldLabel } from '../../../primitives/FieldLabel'
import { FormField } from '../../../shared/FormField'
import { Input } from '../../../shared/FormControls'
import { PROVIDER_LABEL } from '../../../../facades/board-sources/hooks'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { resolveHomeBoardId } from '../../../../facades/boards/resolve-home-board'
import type { useTicketDestination } from '../../../../facades/boards/ticket-destination-hooks'
import { useAgents } from '../../../../facades/agents/queries'
import { useTaskFields } from '../../../../facades/task-fields/hooks'
import { type TaskRecord, useTaskAssignees } from '../../../../facades/tasks/hooks'
import { TicketWorkChip } from '../../ticket-work/TicketWorkChip'
import { devTicketPath } from '../../dev/work/DevWorkTable'
import { useTeamInterface } from '../../../../facades/team/interface'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { RemotePersonPill } from './RemotePersonPill'
import type { PatchTaskDraft, TaskDraft } from './task-dialog-draft'
import { TaskDestinationFields } from './TaskDestinationFields'
import { TaskFieldsSection } from './TaskFieldsSection'
import { TaskLabelsField } from './TaskLabelsField'
import { TaskPlacementField } from './TaskPlacementField'
import { TaskPriorityField } from './TaskPriorityField'
import { TaskTypeField } from './TaskTypeField'
import { TaskEpicField } from './TaskEpicField'
import type { TaskDialogHierarchy } from './useTaskDialogHierarchy'
import type { TaskHierarchyRefusal } from './task-hierarchy-errors'
import { useBoardTaskTypes } from '../../../../facades/task-types/hooks'

type TaskDialogMetaProps = {
  archived: boolean
  /** The board the dialog was opened on, for the placement field. */
  boardId?: string
  canEdit: boolean
  columnId: string | null
  destination: ReturnType<typeof useTicketDestination>
  draft: Pick<TaskDraft, 'assignee' | 'due' | 'fieldValues' | 'labelIds' | 'parentTaskId' | 'priority' | 'typeId'>
  /** The project the ticket's fields and labels belong to. */
  fieldsProjectId: string | null
  /** The ticket's home board as the draft sees it; null is the project's default. */
  homeBoardId: string | null
  /** Where the ticket sits in its board's tree, and what the draft does to that. */
  hierarchy: TaskDialogHierarchy
  /** The save's epic-rule refusal, for the field it names. */
  fieldRefusal: TaskHierarchyRefusal | null
  isEdit: boolean
  /** Closes the dialog as a doorway inside it (*Manage labels…*) is followed. */
  onLeave: () => void
  patchDraft: PatchTaskDraft
  pending: boolean
  pickDestination: boolean
  task: TaskRecord | null | undefined
  taskColumnId?: string | null
}

/**
 * The ticket dialog's right column (`.task-dialog-meta`): where the ticket
 * goes, what an agent's work on it is doing, and the short fields a person
 * sets beside the description — priority, assignee, deadline, column, labels
 * and custom fields. Column moves and custom fields require a saved ticket.
 */
export const TaskDialogMeta = ({
  archived,
  boardId,
  canEdit,
  columnId,
  destination,
  draft,
  fieldRefusal,
  fieldsProjectId,
  hierarchy,
  homeBoardId,
  isEdit,
  onLeave,
  patchDraft,
  pending,
  pickDestination,
  task,
  taskColumnId,
}: TaskDialogMetaProps) => {
  const { t } = useTranslation('projects')
  const openRoute = useOpenRoute()
  const teamInterface = useTeamInterface()
  const [assigneeOpened, setAssigneeOpened] = useState(false)
  // Only an existing ticket can store custom fields. A create would discard them.
  const fields = useTaskFields(isEdit && fieldsProjectId ? fieldsProjectId : undefined)
  const fieldDefinitions = isEdit && !fields.isPlaceholderData ? fields.data ?? [] : []
  const { assignee, due, fieldValues, labelIds, parentTaskId, priority, typeId } = draft
  const delegatedOwner = task?.assigneeDelegated && assignee?.kind === 'user' && assignee.id === task.assigneeUserId
    ? { name: task.assigneeName } : null
  const restingAssigneeLabel = delegatedOwner
    ? delegatedTicketName(delegatedOwner)
    : assignee?.kind === 'user' && assignee.id === task?.assigneeUserId && task.assigneeName
      ? userDisplayLabel(task.assigneeName)
      : assignee?.kind === 'agent' && assignee.id === task?.assigneeAgentId && task.assigneeName
        ? task.assigneeName
        : undefined
  // Assignable people load when the Assignee picker opens, a user custom field needs them,
  // or a restored draft selects a human whose name is not on the ticket payload.
  const needsPeople = assigneeOpened
    || fieldDefinitions.some((field) => field.type === 'user')
    || (assignee?.kind === 'user' && !restingAssigneeLabel)
  const { data: assignees = [] } = useTaskAssignees({ enabled: needsPeople })
  const { data: agents = [] } = useAgents()
  // The project's boards answer which board a ticket's labels live on.
  const boardsQuery = useProjectBoards(fieldsProjectId ?? undefined)
  // A type's role decides the tree: an epic is in no epic (H3).
  const { data: boardTypes = [] } = useBoardTaskTypes(fieldsProjectId, hierarchy.boardId)
  const becomesEpic = hierarchy.draftIsEpic && task?.type?.role !== 'epic'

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
      ...assignees.map((user) => ({ id: user.id, name: userDisplayLabel(user.displayName), kind: 'user' as const })),
      ...agents.map((agent) => ({
        agentVisibility: agent.visibility as AgentVisibility,
        id: agent.id,
        name: agent.name,
        kind: 'agent' as const,
      })),
    ],
    [assignees, agents],
  )

  // A label and a type belong to a board: the ticket's own, or — for a ticket
  // on no board, and for a create from the backlog — the project's default
  // board, which is also where such a create lands. Null until the boards load.
  const labelsBoardId = fieldsProjectId && !boardsQuery.isPlaceholderData
    ? resolveHomeBoardId(boardsQuery.data, homeBoardId)
    : null
  const readOnlySourceName = task?.externalLink?.writeMode === 'read_only'
    ? PROVIDER_LABEL[task.externalLink.provider]
    : null
  const changeAssignee = (next: AssigneeValue) => patchDraft({ assignee: next, assigneeTouched: true })

  return (
    <fieldset className="task-dialog-meta" disabled={!canEdit}>
      {/* Where the ticket goes decides everything after it: the board's
          labels and the project's fields. */}
      {pickDestination ? (
        <TaskDestinationFields
          boardId={destination.boardId}
          boards={destination.boards}
          boardsFailed={destination.boardsFailed}
          disabled={pending}
          // Another board's labels and type would be refused there
          // (LABEL_NOT_ON_BOARD, TYPE_NOT_ON_BOARD), so a new destination
          // starts them over.
          onBoardChange={(nextBoardId) => {
            destination.selectBoard(nextBoardId)
            patchDraft({ labelIds: [], parentTaskId: null, typeId: null })
          }}
          onProjectChange={(nextProjectId) => {
            destination.selectProject(nextProjectId)
            patchDraft({ fieldValues: {}, labelIds: [], parentTaskId: null, typeId: null })
          }}
          projectId={destination.projectId}
          projects={destination.projects}
          projectsLoaded={destination.projectsLoaded}
        />
      ) : null}

      {/* What an agent's work on this ticket is doing, for everyone who reads it. */}
      {isEdit && task ? <TicketWorkChip taskId={task.id} assignmentAction={(agentId) => {
        if (!canEdit || pending || archived || (assignee?.kind === 'agent' && assignee.id === agentId)
          || !agents.some(agent => agent.id === agentId)) {
          return undefined
        }
        return () => changeAssignee({ id: agentId, kind: 'agent' })
      }} /> : null}
      {/* Where its code is being written, and which machine may write it. */}
      {isEdit && task && teamInterface !== 'family' ? (
        <div>
          <button className="admin-button admin-button-secondary min-h-11" data-testid="task-open-in-dev"
            type="button" onClick={() => { onLeave(); openRoute(devTicketPath(task.id)) }}>
            {t('taskDialog.openInDev')}
          </button>
        </div>
      ) : null}

      {/* What the ticket is on its home board: that board's types only. The
          Create menu's ticket has no board until one is chosen, and waits. */}
      <TaskTypeField
        boardId={pickDestination ? destination.boardId : labelsBoardId}
        disabled={!canEdit || pending}
        // An epic holding tickets keeps an epic type (H6); a ticket that
        // becomes an epic leaves its epic in the same draft (H3).
        epicHolds={task?.type?.role === 'epic' ? hierarchy.holds : 0}
        error={fieldRefusal?.field === 'typeId' ? fieldRefusal.message : undefined}
        leaving={becomesEpic && task && (task.parentTaskId || task.iterationId)
          ? { epicTitle: task.parentTaskId ? hierarchy.parent?.title ?? t('task.untitled') : null, sprint: Boolean(task.iterationId) }
          : null}
        onChange={(next) => patchDraft({
          typeId: next,
          ...(boardTypes.find((type) => type.id === next)?.role === 'epic' ? { parentTaskId: null } : {}),
        })}
        onLeave={onLeave}
        projectId={fieldsProjectId}
        value={typeId}
        waitingForBoard={pickDestination && !destination.boardId}
      />

      {/* The epic it sits in: its home board's epics only (H4). */}
      <TaskEpicField
        boardId={hierarchy.boardId}
        disabled={!canEdit || pending}
        draftIsEpic={hierarchy.draftIsEpic}
        parent={hierarchy.parent}
        error={fieldRefusal?.field === 'parentTaskId' ? fieldRefusal.message : undefined}
        onChange={(next) => patchDraft({ parentTaskId: next })}
        projectId={fieldsProjectId}
        task={task}
        value={parentTaskId}
        waitingForBoard={pickDestination && !destination.boardId}
      />

      <TaskPriorityField onChange={(value) => patchDraft({ priority: value })} value={priority} />

      <div className="grid gap-1.5">
        <FieldLabel htmlFor="task-assignee">{t('taskDialog.assignee')}</FieldLabel>
        <div className="flex items-center gap-2">
          <AssigneePicker
            id="task-assignee"
            onChange={changeAssignee}
            onOpen={() => setAssigneeOpened(true)}
            options={assigneeOptions}
            selectedLabel={restingAssigneeLabel}
            value={assignee}
          />
          {delegatedOwner ? <DelegatedTicketIdentity owner={delegatedOwner}>
            <Icon name="circleInfo" size="sm" />
          </DelegatedTicketIdentity> : null}
        </div>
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
          onLeave={onLeave}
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
    </fieldset>
  )
}
