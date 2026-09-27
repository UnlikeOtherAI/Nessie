import type { TaskRecord } from '../../../../facades/tasks/hooks'
import { useTranslation } from 'react-i18next'
import { useProjectBoards } from '../../../../facades/boards/hooks'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { projectBoardColumnName } from '../board-name-presentation'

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
    <FormField help={t('taskFields.columnHelp')} label={t('taskFields.column')}>
      <Select disabled={disabled} onChange={(event) => onChange(event.target.value)} value={columnId ?? ''}>
        {taskBoard.columns.map((column) => (
          <option key={column.id} value={column.id}>
            {projectBoardColumnName(column, t)}
          </option>
        ))}
      </Select>
    </FormField>
  )
}
