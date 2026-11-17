import { useState, type RefObject } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TableDetailResponse, TablePredicate } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { tableRefusalMessage, useRemoveColumn } from '../api'
import type { TableQueryState } from '../useTableQueryState'
import type { ColumnDialogMode } from './ColumnDialog'
import type { GridColumn } from './column-types'

type GridColumnMenuProps = {
  detail: TableDetailResponse
  state: TableQueryState
  open: { column: GridColumn; anchor: RefObject<HTMLElement | null> } | null
  onClose: () => void
  onDialog: (mode: ColumnDialogMode) => void
}

/** "Filter by this column": a condition on the column, added to the filter, for the Filter popover to finish. */
export const withColumnCondition = (where: TablePredicate | null, field: string): TablePredicate => {
  const condition: TablePredicate = { kind: 'predicate', field, op: 'isNotNull' }
  if (!where) return condition
  if (where.kind === 'and') return { kind: 'and', items: [...where.items, condition] }
  return { kind: 'and', items: [where, condition] }
}

/**
 * The caret's menu: Sort A to Z · Sort Z to A · Filter by this column · Edit
 * column · Hide · Insert a column left · Insert a column right · Remove
 * column, which asks once. docs/plans/2026-11-17-team-databases/interface.md → "The grid"
 */
export const GridColumnMenu = ({ detail, onClose, onDialog, open, state }: GridColumnMenuProps) => {
  const { t } = useTranslation('tablesGrid')
  const { pushToast } = useToasts()
  const remove = useRemoveColumn(detail.table.id)
  const [removing, setRemoving] = useState<GridColumn | null>(null)
  const column = open?.column
  const canEdit = detail.access.canEdit

  return (
    <>
      <ContextMenu
        anchor={open ? { kind: 'element', ref: open.anchor } : null}
        items={column ? [
          { kind: 'item', id: 'sort-asc', iconName: 'arrowDownAZ', label: t('header.sortAsc'),
            onSelect: () => state.setOrder([{ by: column.key, dir: 'asc' }]) },
          { kind: 'item', id: 'sort-desc', iconName: 'arrowDownWideNarrow', label: t('header.sortDesc'),
            onSelect: () => state.setOrder([{ by: column.key, dir: 'desc' }]) },
          { kind: 'item', id: 'filter', iconName: 'filter', label: t('header.filter'), onSelect: () => {
            state.setWhere(withColumnCondition(state.parts.where, column.key))
            state.setOpenPopover('filter')
          } },
          { kind: 'separator' },
          { kind: 'item', id: 'edit', iconName: 'pencil', label: t('header.edit'), disabled: !canEdit,
            onSelect: () => onDialog({ kind: 'edit', column }) },
          { kind: 'item', id: 'hide', iconName: 'eye', label: t('header.hide'),
            onSelect: () => state.setHidden([...state.parts.hidden.filter((key) => key !== column.key), column.key]) },
          { kind: 'item', id: 'insert-left', iconName: 'arrowLeft', label: t('header.insertLeft'), disabled: !canEdit,
            onSelect: () => onDialog({ kind: 'insert', besideId: column.id, side: 'left' }) },
          { kind: 'item', id: 'insert-right', iconName: 'arrowRight', label: t('header.insertRight'),
            disabled: !canEdit,
            onSelect: () => onDialog({ kind: 'insert', besideId: column.id, side: 'right' }) },
          { kind: 'separator' },
          { kind: 'item', id: 'remove', iconName: 'trash', label: t('header.remove'), destructive: true,
            disabled: !canEdit, onSelect: () => setRemoving(column) },
        ] : []}
        label={column ? t('header.menu', { name: column.name }) : ''}
        onClose={onClose}
        returnFocusRef={open?.anchor ?? { current: null }}
      />
      <ConfirmDialog
        body={removing ? (
          <Trans components={{ strong: <strong className="text-[color:var(--tx)]" /> }} i18nKey="remove.body"
            ns="tablesGrid" values={{ name: removing.name }} />
        ) : null}
        cancelLabel={t('remove.keep')}
        confirmLabel={t('remove.confirm')}
        destructive
        onCancel={() => { setRemoving(null); remove.reset() }}
        onConfirm={() => {
          if (!removing) return
          remove.mutate(removing.id, {
            onSuccess: () => {
              state.setHidden(state.parts.hidden.filter((key) => key !== removing.key))
              setRemoving(null)
            },
            onError: (error) => pushToast({ title: tableRefusalMessage(error), body: '' }),
          })
        }}
        open={removing !== null}
        pending={remove.isPending}
        title={t('remove.title')}
      />
    </>
  )
}
