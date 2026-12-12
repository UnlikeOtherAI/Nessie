import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useTranslation } from 'react-i18next'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { projectBoardColumnName } from '../../../../facades/boards/board-name-presentation'
import { canMoveToBoardColumn } from './managed-board-moves'

type TaskPlacementFieldProps = {
  boardId?: string
  columnId: string | null
  disabled: boolean
  onChange: (columnId: string) => void
  projectId?: string | null
  task: TaskRecord
  taskColumnId?: string | null
}

/** A ticket's draft column, resolved only from the board that owns the ticket. */
export const TaskPlacementField = ({
  boardId,
  columnId,
  disabled,
  onChange,
  projectId,
  task,
  taskColumnId,
}: TaskPlacementFieldProps) => {
  const { t } = useTranslation('projects')
  const { data: projectBoards = [] } = useProjectBoards(projectId ?? undefined)
  const taskBoardId = task.boardId ?? boardId ?? null
  const taskBoard = projectBoards.find((candidate) => candidate.id === taskBoardId)

  if (!taskColumnId || !taskBoard) return null

  return (
    <FormField help={taskBoard.managedSourceId ? t('linearBoards.moveHelp') : t('taskFields.columnHelp')}
      label={t('taskFields.column')}>
      <Select disabled={disabled} onChange={(event) => {
        const target = taskBoard.columns.find(column => column.id === event.target.value)
        if (target && canMoveToBoardColumn(task, target, taskBoard.managedSourceId)) onChange(target.id)
      }} value={columnId ?? ''}>
        {taskBoard.columns.map((column) => (
          <option disabled={!canMoveToBoardColumn(task, column, taskBoard.managedSourceId)}
            key={column.id} value={column.id}>
            {projectBoardColumnName(column, t)}
          </option>
        ))}
      </Select>
    </FormField>
  )
}
