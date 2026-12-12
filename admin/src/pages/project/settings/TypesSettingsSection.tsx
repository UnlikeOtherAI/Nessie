import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskTypeIcon, TaskTypeRole } from '@nessie/schemas'

import { ColorSwatchPicker } from '../../../components/shared/ColorSwatchPicker'
import { Input } from '../../../components/shared/FormControls'
import { Section } from '../../../components/shared/PageBody'
import { QueryState } from '../../../components/shared/QueryState'
import { SortableSettingsList } from '../../../components/shared/SortableSettingsList'
import { taskTypeName } from '../../../components/shared/task-type-presentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { nextLabelColor } from '../../../facades/task-labels/hooks'
import {
  takenTypeFromError,
  useBoardTaskTypes,
  useCreateBoardTaskType,
  useUpdateBoardTaskType,
} from '../../../facades/task-types/hooks'
import { TaskTypeIconPicker } from './TaskTypeIconPicker'
import { TaskTypeRow } from './TaskTypeRow'

type TypesSettingsSectionProps = {
  /** The board whose types these are — a type belongs to one board. */
  boardId: string
  canAdminister: boolean
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
}

/**
 * Board → Settings → Types (docs/standards/ticket-types-and-epics.md): what a
 * ticket on this board can be. Every board starts with Bug, Feature and Epic;
 * here they are renamed, recoloured, re-marked, reordered and deleted, and
 * new ones made. A ticket's Type field and the board's type filter read this
 * list, and each links back here with *Manage types…*.
 */
export const TypesSettingsSection = ({
  boardId,
  canAdminister,
  onSaveError,
  onSaved,
  projectId,
}: TypesSettingsSectionProps) => {
  const { t } = useTranslation('projects')
  const typesQuery = useBoardTaskTypes(projectId, boardId)
  const create = useCreateBoardTaskType(projectId, boardId)
  const move = useUpdateBoardTaskType(projectId, boardId)
  const types = typesQuery.data ?? []
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState<string>(nextLabelColor(0))
  const [newIcon, setNewIcon] = useState<TaskTypeIcon>('task')
  const [newRole, setNewRole] = useState<TaskTypeRole>('standard')
  const [newError, setNewError] = useState<string | null>(null)

  const startAdding = () => {
    setNewName('')
    setNewColor(nextLabelColor(types.length))
    setNewIcon('task')
    setNewRole('standard')
    setNewError(null)
    setAdding(true)
  }

  const add = () => {
    const name = newName.trim()
    if (!name || create.isPending || move.isPending) return
    setNewError(null)
    create.mutate(
      { color: newColor, icon: newIcon, name, role: newRole },
      {
        onError: (cause) =>
          setNewError(takenTypeFromError(cause)
            ? t('taskTypes.duplicateName')
            : formErrorMessage(cause, t('taskTypes.addError'))),
        onSuccess: () => {
          setAdding(false)
          setNewName('')
          onSaved()
        },
      },
    )
  }

  return (
    <Section
      actions={canAdminister && !adding ? (
        <button
          className="admin-button admin-button-primary admin-button-compact"
            disabled={move.isPending}
          onClick={startAdding}
          type="button"
        >
          {t('taskTypes.newType')}
        </button>
      ) : null}
      description={t('taskTypes.description')}
      title={t('taskTypes.title')}
    >
      {!canAdminister ? (
        <p className="text-sm text-[color:var(--tx3)]">{t('taskTypes.permission')}</p>
      ) : null}

      <QueryState
        emptyLabel={t('taskTypes.empty')}
        errorLabel={t('taskTypes.loadError')}
        isEmpty={types.length === 0}
        loadingLabel={t('taskTypes.loading')}
        query={typesQuery}
      >
        {() => (
          <SortableSettingsList
            disabled={!canAdminister || create.isPending}
            items={types}
            label={(type) => taskTypeName(type, t)}
            onMove={async (id, position) => {
              await move.mutateAsync({ id, position })
              onSaved()
            }}
            onMoveError={(cause) => onSaveError(formErrorMessage(cause, t('taskTypes.reorderError')))}
          >
          {(ordered, busy) => <ul aria-label={t('taskTypes.title')} className="grid divide-y divide-[color:var(--sep)]">
            {ordered.map((type) => (
              <TaskTypeRow
                boardId={boardId}
                canAdminister={canAdminister}
                disabled={busy}
                key={type.id}
                onSaveError={onSaveError}
                onSaved={onSaved}
                projectId={projectId}
                type={type}
                types={types}
              />
            ))}
          </ul>}
          </SortableSettingsList>
        )}
      </QueryState>

      {adding ? (
        <div className="grid gap-1 border-t border-[color:var(--sep)] pt-3" data-testid="new-type-form">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={t('taskTypes.newTypeName')}
              autoFocus
              className="min-w-0 max-w-xs flex-1"
              maxLength={40}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  add()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setAdding(false)
                }
              }}
              placeholder={t('taskTypes.namePlaceholder')}
              size="compact"
              value={newName}
            />
            <ColorSwatchPicker label={t('taskTypes.newTypeColour')} onChange={setNewColor} value={newColor} />
            <TaskTypeIconPicker label={t('taskTypes.newTypeIcon')} onChange={setNewIcon} value={newIcon} />
            <button
              className="admin-button admin-button-primary admin-button-compact"
              disabled={!newName.trim() || create.isPending || move.isPending}
              onClick={add}
              type="button"
            >
              {t('common.add')}
            </button>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => setAdding(false)}
              type="button"
            >
              {t('common.cancel')}
            </button>
          </div>
          <fieldset className="grid gap-1" data-testid="new-type-role">
            <legend className="text-xs font-medium text-[color:var(--tx2)]">{t('taskTypes.roleLegend')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {(['standard', 'epic'] as const).map((role) => (
                <label className="flex min-h-9 items-center gap-2 text-sm text-[color:var(--tx)]" key={role}>
                  <input
                    checked={newRole === role}
                    name="new-type-role"
                    onChange={() => setNewRole(role)}
                    type="radio"
                    value={role}
                  />
                  {role === 'epic' ? t('taskTypes.roleEpic') : t('taskTypes.roleStandard')}
                </label>
              ))}
            </div>
            <p className="text-xs text-[color:var(--tx3)]">{t('taskTypes.roleFixedHint')}</p>
          </fieldset>
          {newError ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{newError}</p> : null}
        </div>
      ) : null}
    </Section>
  )
}
