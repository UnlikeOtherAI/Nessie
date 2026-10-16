import { useTranslation } from 'react-i18next'
import type { BoardRecord } from '../../../../facades/boards/hooks'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { projectBoardName } from '../board-name-presentation'

type TaskDestinationFieldsProps = {
  boardId: string | null
  boards: readonly BoardRecord[]
  boardsFailed: boolean
  disabled: boolean
  onBoardChange: (boardId: string) => void
  onProjectChange: (projectId: string) => void
  projectId: string | null
  projects: readonly { id: string; name: string | null }[]
}

/**
 * Where a ticket made away from any board goes: the project, then — when that
 * project has more than one — the board. A project with a single board shows
 * no second field, for the reason `BoardSwitcher` shows no strip: one choice
 * names no decision, and the ticket lands on that board either way.
 */
export const TaskDestinationFields = ({
  boardId,
  boards,
  boardsFailed,
  disabled,
  onBoardChange,
  onProjectChange,
  projectId,
  projects,
}: TaskDestinationFieldsProps) => {
  const { t } = useTranslation('projects')
  return (
    <>
      {/* Create waits for the project's boards; when they cannot be read the
          field says why, rather than leaving a disabled button unexplained. */}
      <FormField
        error={boardsFailed ? t('taskDialog.boardsLoadError') : undefined}
        label={t('taskDialog.project')}
        required
      >
        <Select
          disabled={disabled}
          onChange={(event) => onProjectChange(event.target.value)}
          value={projectId ?? ''}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name ?? t('projectSettings.projectNameUnavailable')}
            </option>
          ))}
        </Select>
      </FormField>

      {boards.length > 1 ? (
        <FormField label={t('taskDialog.board')} required>
          <Select
            disabled={disabled}
            onChange={(event) => onBoardChange(event.target.value)}
            value={boardId ?? ''}
          >
            {boards.map((board) => (
              <option key={board.id} value={board.id}>
                {board.iconEmoji ? `${board.iconEmoji} ${projectBoardName(board, t)}` : projectBoardName(board, t)}
              </option>
            ))}
          </Select>
        </FormField>
      ) : null}
    </>
  )
}
