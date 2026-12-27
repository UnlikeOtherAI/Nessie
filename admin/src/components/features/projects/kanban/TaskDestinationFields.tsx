import { useTranslation } from 'react-i18next'
import type { useTicketDestination } from '../../../../facades/boards/ticket-destination-hooks'
import { Button } from '../../../primitives/Button'
import { Notice } from '../../../primitives/Notice'
import { FormField } from '../../../shared/FormField'
import { Select } from '../../../shared/FormControls'
import { projectBoardName } from '../../../../facades/boards/board-name-presentation'

type TaskDestinationFieldsProps = {
  destination: ReturnType<typeof useTicketDestination>
  disabled: boolean
  onBoardChange: (boardId: string) => void
  onProjectChange: (projectId: string) => void
}

/**
 * Where a ticket made away from any board goes: the project, then — when that
 * project has more than one — the board. A project with a single board shows
 * no second field, for the reason `BoardSwitcher` shows no strip: one choice
 * names no decision, and the ticket lands on that board either way.
 */
export const TaskDestinationFields = ({
  destination,
  disabled,
  onBoardChange,
  onProjectChange,
}: TaskDestinationFieldsProps) => {
  const { t } = useTranslation('projects')
  const { t: commonT } = useTranslation('common')
  const { boardId, boards, failure, projectId, projects, projectsLoaded } = destination
  const recovery = failure ? (
    <Notice role="alert" size="sm" tone="danger">
      <div className="flex flex-wrap items-center gap-2">
        {failure.projects ? t('directory.error') : t('taskDialog.boardsLoadError')}
        <Button compact disabled={disabled || failure.retrying} onClick={failure.retry} type="button">
          {commonT('retry')}
        </Button>
      </div>
    </Notice>
  ) : null
  if (failure?.projects) return recovery
  if (projectsLoaded && projects.length === 0) {
    return (
      <Notice role="status" size="sm" tone="warning">
        {t('taskDialog.noWritableDestination')}
      </Notice>
    )
  }
  return (
    <>
      <FormField label={t('taskDialog.project')} required>
        <Select
          disabled={disabled || !projectsLoaded}
          onChange={(event) => onProjectChange(event.target.value)}
          value={projectId ?? ''}
        >
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </Select>
      </FormField>
      {recovery}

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
