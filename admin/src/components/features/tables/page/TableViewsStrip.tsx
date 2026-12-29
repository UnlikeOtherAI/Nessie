import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableColumn, TableDetailResponse, TableView } from '@nessie/schemas'
import { useToasts } from '../../../../providers/ToastProvider'
import { ContextMenu } from '../../../overlays/ContextMenu'
import type { ContextMenuAnchor } from '../../../overlays/useContextMenu'
import { Icon } from '../../../primitives/icons'
import { TabBar } from '../../../primitives/TabBar'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { tableRefusalMessage, useDeleteTableView, useUpdateTableView } from '../api'
import { RenameViewDialog } from '../dialogs/RenameViewDialog'
import { viewUpdateFromParts } from '../query-state'
import type { TableQueryState } from '../useTableQueryState'

/** The tab that is every row, unsorted; every other tab is a saved view's id. */
export const ALL_ROWS_TAB = 'all'
type ViewAction = { kind: 'menu' | 'rename' | 'delete'; viewId: string }

type TableViewsStripProps = {
  columns: readonly TableColumn[]
  detail: TableDetailResponse
  onSelect: (tab: string) => void
  /** The open view, or null on All rows. */
  selected: TableView | null
  state: TableQueryState
}

/**
 * Views: All rows, then each saved view, as the shared tab strip kept in the
 * address. The open view's menu renames it, keeps what the bar now shows in
 * it, or deletes it. On a phone the strip scrolls sideways.
 * docs/plans/2026-11-17-team-databases/interface.md → "3. A table"
 */
export const TableViewsStrip = ({ columns, detail, onSelect, selected, state }: TableViewsStripProps) => {
  const { t } = useTranslation('tables')
  const { pushToast } = useToasts()
  const menuRef = useRef<HTMLButtonElement>(null)
  const anchor = useMemo<ContextMenuAnchor>(() => ({ kind: 'element', ref: menuRef }), [])
  const [action, setAction] = useState<ViewAction | null>(null)
  // A refreshed list may remove the view under an open menu or dialog.
  if (action && action.viewId !== selected?.id) setAction(null)
  const update = useUpdateTableView(detail.table.id)
  const remove = useDeleteTableView(detail.table.id)
  const liveKeys = columns.filter((column) => !column.removedAt).map((column) => column.key)
  const views = [...detail.views].sort((a, b) => a.position - b.position)

  return (
    <div className="flex min-w-0 items-center gap-1" data-testid="table-views">
      <div className="min-w-0 flex-1 overflow-x-auto">
        <TabBar
          ariaLabel={t('views.label')}
          collapse="never"
          items={[{ label: t('views.all'), value: ALL_ROWS_TAB },
            ...views.map((view) => ({ label: view.name, value: view.id }))]}
          onChange={onSelect}
          value={selected?.id ?? ALL_ROWS_TAB}
        />
      </div>
      {selected ? (
        <button aria-label={t('views.menu', { name: selected.name })}
          className="admin-button admin-button-secondary inline-flex shrink-0 items-center"
          onClick={() => setAction({ kind: 'menu', viewId: selected.id })} ref={menuRef} type="button">
          <Icon name="ellipsis" size="sm" />
        </button>
      ) : null}
      {selected ? (
        <>
          <ContextMenu
            anchor={action?.kind === 'menu' ? anchor : null}
            items={[
              { disabled: update.isPending, iconName: 'pencil', id: 'rename', kind: 'item', label: t('views.rename'),
                onSelect: () => { update.reset(); setAction({ kind: 'rename', viewId: selected.id }) } },
              { disabled: update.isPending || !state.changedFromView, iconName: 'refresh', id: 'update', kind: 'item',
                label: t('views.update'), onSelect: () => update.mutate({
                  update: viewUpdateFromParts(selected, detail.table.key, state.parts, liveKeys), viewId: selected.id,
                }, { onError: error => pushToast({ title: tableRefusalMessage(error), body: '' }) }) },
              { kind: 'separator' },
              { destructive: true, disabled: update.isPending || remove.isPending, iconName: 'trash', id: 'delete',
                kind: 'item', label: t('views.delete'),
                onSelect: () => { remove.reset(); setAction({ kind: 'delete', viewId: selected.id }) } },
            ]}
            label={t('views.menu', { name: selected.name })}
            onClose={() => setAction(null)}
            returnFocusRef={menuRef}
          />
          {action?.kind === 'rename' ? (
            <RenameViewDialog
              error={update.error ? tableRefusalMessage(update.error) : null}
              initialName={selected.name}
              onClose={() => setAction(null)}
              onRename={(name) => update.mutate({ update: { name }, viewId: action.viewId },
                { onSuccess: () => setAction(null) })}
              open
              pending={update.isPending}
            />
          ) : null}
          <ConfirmDialog
            body={remove.error ? tableRefusalMessage(remove.error) : t('views.deleteBody')}
            confirmLabel={t('views.deleteConfirm')}
            destructive
            onCancel={() => setAction(null)}
            onConfirm={() => {
              if (action?.kind !== 'delete') return
              remove.mutate(action.viewId, { onSuccess: () => { setAction(null); onSelect(ALL_ROWS_TAB) } })
            }}
            open={action?.kind === 'delete'}
            pending={remove.isPending}
            title={t('views.deleteTitle', { name: selected.name })}
          />
        </>
      ) : null}
    </div>
  )
}
