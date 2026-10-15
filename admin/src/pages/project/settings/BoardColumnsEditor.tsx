import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BoardColumnRecord, ColumnCategory } from '../../../facades/boards/hooks'
import { useCreateColumn, useDeleteColumn, useUpdateColumn } from '../../../facades/boards/hooks'
import { ConfirmDialog } from '../../../components/shared/ConfirmDialog'
import { Input, Select } from '../../../components/shared/FormControls'
import { CATEGORY_ORDER } from '../../../components/features/projects/kanban/kanban-config'
import { EmojiField } from '../../../components/shared/EmojiField'
import { Icon } from '../../../components/primitives/icons'
import { Pill } from '../../../components/primitives/Pill'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { projectBoardColumnName } from '../../../components/features/projects/board-name-presentation'
import { usePatchQueue } from '../../../hooks/usePatchQueue'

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

/** The states of every source in the project whose category matches a column. */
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
  isFirst: boolean
  isLast: boolean
  nextId?: string
  nextPosition?: number
  onSaveError: (message: string) => void
  onSaved: () => void
  prevId?: string
  prevPosition?: number
  projectId: string
}

const ColumnRow = ({
  bindableStates,
  boardId,
  column,
  isFirst,
  isLast,
  nextId,
  nextPosition,
  onSaveError,
  onSaved,
  prevId,
  prevPosition,
  projectId,
}: ColumnRowProps) => {
  const { t } = useTranslation('projects')
  const update = useUpdateColumn(projectId, boardId)
  const remove = useDeleteColumn(projectId, boardId)
  const [name, setName] = useState(column.name)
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

  const commitName = () => {
    const trimmed = name.trim()
    if (!trimmed || trimmed === column.name) return
    update.mutate(
      { id: column.id, name: trimmed },
      {
        onError: (cause) => onSaveError(formErrorMessage(cause, t('boardSettings.renameColumnError'))),
        onSuccess: onSaved,
      },
    )
  }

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

  // Reorder by swapping this column's position with its neighbour's.
  const swapWith = (otherId?: string, otherPosition?: number) => {
    if (otherId === undefined || otherPosition === undefined) return
    update.mutate({ id: column.id, position: otherPosition })
    update.mutate({ id: otherId, position: column.position })
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-col">
          <button
            aria-label={t('boardSettings.moveUp')}
            className="h-11 w-11 text-[10px] text-[color:var(--tx3)] hover:text-[color:var(--tx)]
              disabled:opacity-30"
            disabled={isFirst}
            onClick={() => swapWith(prevId, prevPosition)}
            type="button"
          >
            ▲
          </button>
          <button
            aria-label={t('boardSettings.moveDown')}
            className="h-11 w-11 text-[10px] text-[color:var(--tx3)] hover:text-[color:var(--tx)]
              disabled:opacity-30"
            disabled={isLast}
            onClick={() => swapWith(nextId, nextPosition)}
            type="button"
          >
            ▼
          </button>
        </div>
        <EmojiField
          disabled={update.isPending}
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
          aria-label={t('boardSettings.columnName')}
          className="min-h-11 min-w-32 flex-1"
          onBlur={commitName}
          onChange={(event) => setName(event.target.value)}
          size="compact"
          value={name}
        />
        <CategorySelect
          ariaLabel={t('boardSettings.columnCategory')}
          onChange={commitCategory}
          value={column.category}
        />
        <button
          className="min-h-11 px-2 text-xs text-[color:var(--tx3)] hover:text-[color:var(--danger-text)]"
          onClick={() => setDeleteOpen(true)}
          type="button"
        >
          {t('common.delete')}
        </button>
      </div>

      {/* Binding a column to specific external states is what lets "Code
          review" and "QA" be two Review columns that mean different things
          upstream — and it decides which state a move writes back. */}
      {matching.length > 0 ? (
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
    </>
  )
}

type BoardColumnsEditorProps = {
  bindableStates: BindableState[]
  boardId: string
  columns: BoardColumnRecord[]
  onSaveError: (message: string) => void
  onSaved: () => void
  projectId: string
}

/**
 * The columns of one board. Every column maps to one of the four lifecycle
 * stages, because those are what the worker, approvals and transitions drive —
 * a board with no column for a stage simply does not show that work, which is
 * how a "Review queue" board is built without any filter vocabulary.
 */
export const BoardColumnsEditor = ({
  bindableStates,
  boardId,
  columns,
  onSaveError,
  onSaved,
  projectId,
}: BoardColumnsEditorProps) => {
  const { t } = useTranslation('projects')
  const createColumn = useCreateColumn(projectId, boardId)
  const [newName, setNewName] = useState('')
  const [newEmoji, setNewEmoji] = useState<string | null>(null)
  const [newCategory, setNewCategory] = useState<ColumnCategory>('todo')
  const ordered = [...columns].sort((a, b) => a.position - b.position)

  const handleAdd = () => {
    const trimmed = newName.trim()
    if (!trimmed) return
    createColumn.mutate(
      { name: trimmed, category: newCategory, iconEmoji: newEmoji },
      {
        onError: (cause) => onSaveError(formErrorMessage(cause, t('boardSettings.addColumnError'))),
        onSuccess: () => {
          setNewName('')
          setNewEmoji(null)
        },
      },
    )
  }

  return (
    <>
      <div className="grid gap-2">
        {ordered.map((column, index) => (
          <ColumnRow
            key={column.id}
            bindableStates={bindableStates}
            boardId={boardId}
            column={column}
            isFirst={index === 0}
            isLast={index === ordered.length - 1}
            nextId={ordered[index + 1]?.id}
            nextPosition={ordered[index + 1]?.position}
            onSaveError={onSaveError}
            onSaved={onSaved}
            prevId={ordered[index - 1]?.id}
            prevPosition={ordered[index - 1]?.position}
            projectId={projectId}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[color:var(--sep)] pt-3">
        <EmojiField
          disabled={createColumn.isPending}
          fallback={<Icon name="smile" size="md" />}
          label={t('columnIcon.choose')}
          onChange={setNewEmoji}
          removeLabel={t('columnIcon.remove')}
          value={newEmoji}
        />
        <Input
          aria-label={t('boardSettings.newColumnName')}
          className="min-h-11 min-w-32 flex-1"
          onChange={(event) => setNewName(event.target.value)}
          placeholder={t('boardSettings.newColumnNamePlaceholder')}
          size="compact"
          value={newName}
        />
        <CategorySelect
          ariaLabel={t('boardSettings.newColumnCategory')}
          onChange={setNewCategory}
          value={newCategory}
        />
        <button
          className="admin-button admin-button-primary admin-button-compact min-h-11"
          disabled={!newName.trim() || createColumn.isPending}
          onClick={handleAdd}
          type="button"
        >
          {t('boardSettings.addColumn')}
        </button>
      </div>
    </>
  )
}
