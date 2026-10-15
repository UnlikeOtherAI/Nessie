import type { ProjectRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../../../components/shared/FormControls'
import { FormField } from '../../../components/shared/FormField'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { projectBoardName } from '../../../components/features/projects/board-name-presentation'
import type { LinearDestinationDraft } from './linear-board-draft'

/**
 * The same destination choice for All, General and each provider project. A
 * pick is a finished change; a typed board name is `typed` until the field is
 * left (`onCommit`), so the setup can save each the way it should.
 */
export const LinearBoardDestinationFields = ({ value, onChange, onCommit, projects, sourceId, label, disabled }: {
  value: LinearDestinationDraft
  onChange: (value: LinearDestinationDraft, typed?: boolean) => void
  onCommit?: () => void
  projects: readonly ProjectRecord[]
  sourceId: string
  label: string
  disabled: boolean
}) => {
  const { t } = useTranslation('projects')
  const boards = useProjectBoards(value.projectId)
  const canModify = useCanModifyProject(value.projectId)
  const eligible = (boards.data ?? []).filter(board => board.id === value.boardId
    || !board.isDefault && (!board.managedSourceId || board.managedSourceId === sourceId))
  return <div className="grid min-w-0 gap-3 sm:grid-cols-3">
    <FormField className="min-w-0" label={t('linearBoards.destinationProject', { name: label })}>
      <Select disabled={disabled} value={value.projectId} onChange={event =>
        onChange({ ...value, projectId: event.target.value, boardId: null })}>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </Select>
    </FormField>
    <FormField className="min-w-0" help={boards.isError ? t('linearBoards.boardsError')
      : !canModify ? t('linearBoards.projectPermission') : undefined}
      label={t('linearBoards.destinationBoard', { name: label })}>
      <Select disabled={disabled || !canModify || !boards.isSuccess || boards.isFetching}
        value={value.boardId ?? ''} onChange={event => {
          const boardId = event.target.value || null
          const selected = boards.data?.find(board => board.id === boardId)
          onChange({ ...value, boardId, name: selected?.name ?? value.name })
        }}>
        <option value="">{t('linearBoards.newBoard')}</option>
        {eligible.map(board => <option key={board.id} value={board.id}>{projectBoardName(board, t)}</option>)}
      </Select>
    </FormField>
    <FormField className="min-w-0" label={t('linearBoards.boardName', { name: label })}>
      <Input disabled={disabled || !canModify} maxLength={120} onBlur={onCommit} value={value.name}
        onChange={event => onChange({ ...value, name: event.target.value }, true)} />
    </FormField>
  </div>
}
