import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardColumnRecord, ColumnCategory } from '../../../facades/boards/hooks'
import { useCreateColumn, useDeleteColumn, useUpdateColumn } from '../../../facades/boards/hooks'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Input, Select } from '../../../components/shared/FormControls'
import { fieldErrorAria, renderFieldError } from '../../../components/shared/FormFieldError'
import { SaveStatus } from '../../../components/shared/SaveStatus'
import { CATEGORY_ORDER } from '../../../components/features/projects/kanban/kanban-config'
import { EmojiField } from '../../../components/shared/EmojiField'
import { Icon } from '../../../components/primitives/icons'
import { Pill } from '../../../components/primitives/Pill'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { projectBoardColumnName } from '../../../facades/boards/board-name-presentation'
import { usePatchQueue } from '../../../hooks/usePatchQueue'
import { SortableSettingsItem, SortableSettingsList } from '../../../components/shared/SortableSettingsList'
import { COLUMN_NAME_LIMIT, useBoardNameEdit } from './useBoardNameEdit'

const CategorySelect = ({
  value,
  disabled,
  onChange,
  ariaLabel,
}: {
  value: ColumnCategory
  disabled?: boolean
  onChange: (category: ColumnCategory) => void
  ariaLabel: string
}) => {
  const { t } = useTranslation('projects')
  return <Select
    aria-label={ariaLabel}
    className="min-h-11 max-w-[160px]"
    disabled={disabled}
    onChange={(event) => onChange(event.target.value as ColumnCategory)}
    size="compact"
    value={value}
  >
    {CATEGORY_ORDER.map((category) => (
      <option key={category} value={category}>
        {t(`boardSettings.stage.${category}`)}
      </option>
    ))}
  </Select>
}

/** The states of this board's connected sources, matched to columns by category. */
export type BindableState = {
  sourceId: string
  sourceName: string
  externalStateId: string
  externalStateName: string
  category: ColumnCategory
}

type ColumnRowProps = {
  bindableStates: BindableState[]
  boardId: string
  column: BoardColumnRecord
  disabled: boolean
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
  showMapping: boolean
}

const ColumnRow = ({
  bindableStates,
  boardId,
  column,
  disabled,
  onSaveError,
  onSaved,
  projectId,
  showMapping,
}: ColumnRowProps) => {
  const { t } = useTranslation('projects')
  const update = useUpdateColumn(projectId, boardId)
  const remove = useDeleteColumn(projectId, boardId)
  const name = useBoardNameEdit({
    kind: 'column', stored: column.name,
    saveName: next => update.mutateAsync({ id: column.id, name: next }),
    onSaveError, onSaved,
  })
  const nameId = `board-column-name-${column.id}`
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [bindings, setBindings] = useState(column.stateBindings)
  const currentBindings = useRef(bindings)
  const confirmedBindings = useRef(column.stateBindings)
  const bindingQueue = usePatchQueue<{ stateBindings: BoardColumnRecord['stateBindings'] }>(
    async (patch) => {
      const saved = await update.mutateAsync({ id: column.id, ...patch })
      confirmedBindings.current = saved.stateBindings
      onSaved()
    },
    (_patch, cause) => {
      currentBindings.current = confirmedBindings.current
      setBindings(confirmedBindings.current)
      onSaveError(formErrorMessage(cause, t('boardSettings.bindingError')))
    },
  )
  useEffect(() => {
    if (bindingQueue.saving) return
    currentBindings.current = column.stateBindings
    confirmedBindings.current = column.stateBindings
    setBindings(column.stateBindings)
  }, [bindingQueue.saving, column.stateBindings])

  const commitCategory = (category: ColumnCategory) => {
    update.mutate(
      { id: column.id, category },
      {
        onError: (cause) =>
          onSaveError(formErrorMessage(cause, t('boardSettings.changeCategoryError'))),
        onSuccess: onSaved,
      },
    )
  }

  const matching = bindableStates.filter((state) => state.category === column.category)

  const toggleBinding = (state: BindableState) => {
    const previous = currentBindings.current
    const bound = previous.some(
      (binding) =>
        binding.sourceId === state.sourceId &&
        binding.externalStateId === state.externalStateId,
    )
    const next = bound
          ? previous.filter(
              (binding) =>
                !(
                  binding.sourceId === state.sourceId &&
                  binding.externalStateId === state.externalStateId
                ),
            )
          : [
              ...previous,
              { sourceId: state.sourceId, externalStateId: state.externalStateId },
            ]
    currentBindings.current = next
    setBindings(next)
    bindingQueue.save({ stateBindings: next })
  }

  return (
    <SortableSettingsItem
      className="grid gap-2"
      disabled={disabled || update.isPending || remove.isPending}
      id={column.id}
      label={projectBoardColumnName(column, t)}
    >
      {(handle) => <>
      <div className="flex flex-wrap items-center gap-2">
        {handle}
        <EmojiField
          disabled={disabled || update.isPending}
          fallback={<Icon name="smile" size="md" />}
          label={t('columnIcon.chooseNamed', { name: column.name })}
          onChange={(iconEmoji) => update.mutate({ id: column.id, iconEmoji }, {
            onError: (cause) => onSaveError(formErrorMessage(cause, t('columnIcon.saveError'))),
            onSuccess: onSaved,
          })}
          removeLabel={t('columnIcon.remove')}
          value={column.iconEmoji}
        />
        <Input
          {...name.input}
          {...fieldErrorAria(nameId, name.validation)}
          aria-label={t('boardSettings.columnName')}
          className="min-h-11 min-w-32 flex-1"
          disabled={disabled}
          id={nameId}
          required
          size="compact"
        />
        {showMapping ? <CategorySelect
          ariaLabel={t('boardSettings.columnCategory')}
          disabled={disabled}
          onChange={commitCategory}
          value={column.category}
        /> : null}
        <button
          className="min-h-11 px-2 text-xs text-[color:var(--tx3)] hover:text-[color:var(--danger-text)]"
          disabled={disabled}
          onClick={() => setDeleteOpen(true)}
          type="button"
        >
          {t('common.delete')}
        </button>
      </div>

      {renderFieldError(nameId, name.validation)}
      {name.status && <SaveStatus {...name.status} />}
      {/* Binding a column to specific external states is what lets "Code
          review" and "QA" be two Review columns that mean different things
          upstream — and it decides which state a move writes back. */}
      {showMapping && matching.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 pl-6">
          <span className="text-xs text-[color:var(--tx3)]">{t('boardSettings.shows')}</span>
          {matching.map((state) => {
            const bound = bindings.some(
              (binding) =>
                binding.sourceId === state.sourceId &&
                binding.externalStateId === state.externalStateId,
            )
            return (
              <button
                className="rounded-full"
                key={`${state.sourceId}:${state.externalStateId}`}
                disabled={disabled}
                onClick={() => toggleBinding(state)}
                type="button"
              >
                <Pill size="sm" tone={bound ? 'accent' : 'outline'} uppercase={false}>
                  {state.sourceName} · {state.externalStateName}
                </Pill>
              </button>
            )
          })}
          {bindings.length === 0 ? (
            <span className="text-xs text-[color:var(--tx3)]">
              — {t('boardSettings.everythingInStage')}
            </span>
          ) : null}
        </div>
      ) : null}

      <ConfirmDialog
        body={t('boardSettings.deleteColumnBody')}
        confirmLabel={t('common.delete')}
        destructive
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => {
          setDeleteOpen(false)
          remove.mutate(column.id)
        }}
        open={deleteOpen}
        title={t('boardSettings.deleteColumnTitle', { name: projectBoardColumnName(column, t) })}
      />
      </>}
    </SortableSettingsItem>
  )
}

type BoardColumnsEditorProps = {
  bindableStates: BindableState[]
  boardId: string
  columns: BoardColumnRecord[]
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
  showMapping: boolean
}

/** Custom boards edit columns directly; connected boards also expose state mapping. */
export const BoardColumnsEditor = ({
  bindableStates,
  boardId,
  columns,
  onSaveError,
  onSaved,
  projectId,
  showMapping,
}: BoardColumnsEditorProps) => {
  const { t } = useTranslation('projects')
  const createColumn = useCreateColumn(projectId, boardId)
  const moveColumn = useUpdateColumn(projectId, boardId)
  const [newName, setNewName] = useState('')
  const newNameId = `board-column-new-${boardId}`
  const newNameError = newName.trim().length > COLUMN_NAME_LIMIT
    ? t('boardSettings.nameLimit', { limit: COLUMN_NAME_LIMIT }) : undefined
  const [newEmoji, setNewEmoji] = useState<string | null>(null)
  const [newCategory, setNewCategory] = useState<ColumnCategory>('todo')
  const ordered = [...columns].sort((a, b) => a.position - b.position)

  const handleAdd = () => {
    const trimmed = newName.trim()
    if (!trimmed || newNameError) return
    createColumn.mutate(
      { name: trimmed, category: showMapping ? newCategory : 'todo', iconEmoji: newEmoji },
      {
        onError: (cause) => onSaveError(formErrorMessage(cause, t('boardSettings.addColumnError'))),
        onSuccess: () => {
          setNewName('')
          setNewEmoji(null)
          onSaved()
        },
      },
    )
  }

  return (
    <>
      <SortableSettingsList
        disabled={createColumn.isPending}
        items={ordered}
        label={(column) => projectBoardColumnName(column, t)}
        onMove={async (id, position) => {
          await moveColumn.mutateAsync({ id, position })
          onSaved()
        }}
        onMoveError={(cause) => onSaveError(formErrorMessage(cause, t('boardSettings.reorderError')))}
      >
      {(rows, busy) => <div className="grid gap-2">
        {rows.map((column) => (
          <ColumnRow
            key={column.id}
            bindableStates={bindableStates}
            boardId={boardId}
            column={column}
            disabled={busy}
            onSaveError={onSaveError}
            onSaved={onSaved}
            projectId={projectId}
            showMapping={showMapping}
          />
        ))}
      </div>}
      </SortableSettingsList>

      <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)] pt-3">
        <EmojiField
          disabled={createColumn.isPending || moveColumn.isPending}
          fallback={<Icon name="smile" size="md" />}
          label={t('columnIcon.choose')}
          onChange={setNewEmoji}
          removeLabel={t('columnIcon.remove')}
          value={newEmoji}
        />
        <Input
          {...fieldErrorAria(newNameId, newNameError)}
          aria-label={t('boardSettings.newColumnName')}
          className="min-h-11 min-w-32 flex-1"
          disabled={createColumn.isPending || moveColumn.isPending}
          id={newNameId}
          onChange={(event) => setNewName(event.target.value)}
          placeholder={t('boardSettings.newColumnNamePlaceholder')}
          size="compact"
          value={newName}
        />
        {showMapping ? <CategorySelect
          ariaLabel={t('boardSettings.newColumnCategory')}
          onChange={setNewCategory}
          value={newCategory}
          disabled={createColumn.isPending || moveColumn.isPending}
        /> : null}
        <button
          className="admin-button admin-button-primary admin-button-compact min-h-11"
          disabled={!newName.trim() || !!newNameError || createColumn.isPending || moveColumn.isPending}
          onClick={handleAdd}
          type="button"
        >
          {t('boardSettings.addColumn')}
        </button>
      </div>
      {renderFieldError(newNameId, newNameError)}
    </>
  )
}
