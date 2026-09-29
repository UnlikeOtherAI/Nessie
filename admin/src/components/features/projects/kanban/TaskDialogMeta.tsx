import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentVisibility } from '@nessie/schemas'
import { AssigneePicker, type AssigneeOption } from '../../../shared/AssigneePicker'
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
import { RemotePersonPill } from './RemotePersonPill'
import type { PatchTaskDraft, TaskDraft } from './task-dialog-draft'
import { TaskDestinationFields } from './TaskDestinationFields'
import { TaskFieldsSection } from './TaskFieldsSection'
import { TaskLabelsField } from './TaskLabelsField'
import { TaskPlacementField } from './TaskPlacementField'
import { TaskPriorityField } from './TaskPriorityField'
import { TaskTypeField } from './TaskTypeField'

type TaskDialogMetaProps = {
  archived: boolean
  /** The board the dialog was opened on, for the placement field. */
  boardId?: string
  canEdit: boolean
  columnId: string | null
  destination: ReturnType<typeof useTicketDestination>
  draft: Pick<TaskDraft, 'assignee' | 'due' | 'fieldValues' | 'labelIds' | 'priority' | 'typeId'>
  /** The project the ticket's fields and labels belong to. */
  fieldsProjectId: string | null
  /** The ticket's home board as the draft sees it; null is the project's default. */
  homeBoardId: string | null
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
 * and custom fields. Every value is the dialog's draft, saved with its one
 * explicit Save.
 */
export const TaskDialogMeta = ({
  archived,
  boardId,
  canEdit,
  columnId,
  destination,
  draft,
  fieldsProjectId,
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
  const { data: assignees = [] } = useTaskAssignees()
  const { data: agents = [] } = useAgents()
  const { data: fieldDefinitions = [] } = useTaskFields(fieldsProjectId ?? undefined)
  // The project's boards answer which board a ticket's labels live on.
  const boardsQuery = useProjectBoards(fieldsProjectId ?? undefined)
  const { assignee, due, fieldValues, labelIds, priority, typeId } = draft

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

  // A label and a type belong to a board: the ticket's own, or — for a ticket
  // on no board, and for a create from the backlog — the project's default
  // board, which is also where such a create lands. Null until the boards load.
  const labelsBoardId = fieldsProjectId && !boardsQuery.isPlaceholderData
    ? resolveHomeBoardId(boardsQuery.data, homeBoardId)
    : null
  const readOnlySourceName = task?.externalLink?.writeMode === 'read_only'
    ? PROVIDER_LABEL[task.externalLink.provider]
    : null

  return (
    <div className="task-dialog-meta">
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
            patchDraft({ labelIds: [], typeId: null })
          }}
          onProjectChange={(nextProjectId) => {
            destination.selectProject(nextProjectId)
            patchDraft({ fieldValues: {}, labelIds: [], typeId: null })
          }}
          projectId={destination.projectId}
          projects={destination.projects}
        />
      ) : null}

      {/* What an agent's work on this ticket is doing, for everyone who reads it. */}
      {isEdit && task ? <TicketWorkChip taskId={task.id} /> : null}

      {/* What the ticket is on its home board: that board's types only. The
          Create menu's ticket has no board until one is chosen, and waits. */}
      <TaskTypeField
        boardId={pickDestination ? destination.boardId : labelsBoardId}
        disabled={!canEdit || pending}
        onChange={(next) => patchDraft({ typeId: next })}
        onLeave={onLeave}
        projectId={fieldsProjectId}
        value={typeId}
        waitingForBoard={pickDestination && !destination.boardId}
      />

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
    </div>
  )
}
