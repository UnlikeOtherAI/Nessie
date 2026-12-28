import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { copyInternalLink, internalDocumentLink } from '../../../../lib/document-link'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useToasts } from '../../../../providers/ToastProvider'
import type { PageHeaderMenuItem } from '../../../shared/page-header-action-types'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { tableRefusalMessage, useDeleteTable, useRestoreTable, useUpdateTable } from '../api'
import { DeleteTableDialog } from '../dialogs/DeleteTableDialog'
import { TableSettingsDialog } from '../dialogs/TableSettingsDialog'
import { TableGridSlot } from '../grid/TableGridSlot'
import { TableHistoryDrawer } from '../history/TableHistoryDrawer'
import { TablesMark } from '../TablesIcon'
import { isTableFull } from '../page-state'
import { tablePagePath, useTablesPaths } from '../paths'
import { TableQueryPanelSlot } from '../query/TableQueryPanelSlot'
import { TableExportDialog } from '../transfer/TableExportDialog'
import { useTableQueryState } from '../useTableQueryState'
import { TableBar, TableSearchField } from './TableBar'
import { TableDeletedState } from './TableDeletedState'
import type { TableExportRowsTarget, TableOverlay } from './slot-props'
import { ALL_ROWS_TAB, TableViewsStrip } from './TableViewsStrip'

/**
 * A table: the page a person spends their time on. Below the title row, in
 * order: the description, the views, the bar, then the question panel and
 * the grid, which own their scrolling — the page itself never scrolls.
 * docs/plans/2026-11-17-team-databases/interface.md → "3. A table"
 */
export const TableScreen = ({ detail }: { detail: TableDetailResponse }) => {
  const { t } = useTranslation('tables')
  const { t: finder } = useTranslation('knowledgeFinder')
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const backToList = () => void openRoute(paths.list)
  const { pushToast } = useToasts()
  const phone = useNavigationLayout() === 'single'
  const { table, columns, views } = detail
  const [tab, selectTab] = useTabParam('view', [ALL_ROWS_TAB, ...views.map((view) => view.id)], ALL_ROWS_TAB)
  const view = views.find((candidate) => candidate.id === tab) ?? null
  const finishEditRef = useRef<(() => boolean) | null>(null)
  const finishEdit = useCallback(() => finishEditRef.current?.() ?? true, [])
  const state = useTableQueryState(table, columns, view, finishEdit)
  const rename = useUpdateTable(table.id)
  const remove = useDeleteTable(table.id)
  const restore = useRestoreTable()
  const [asking, setAsking] = useState(false)
  const [overlay, setOverlay] = useState<TableOverlay | null>(null)
  // What Export selected or Export these rows named; null for More › Export and the bar.
  const [exportRows, setExportRows] = useState<TableExportRowsTarget | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [addRowRequest, setAddRowRequest] = useState(0)
  const [showAsTable, setShowAsTable] = useState(false)

  if (table.deletedAt) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ScreenHeader leading={<TablesMark />} onBack={backToList} title={table.name} />
        <TableDeletedState error={restore.error ? tableRefusalMessage(restore.error) : null}
          onRestore={() => restore.mutate(table.id)} restoring={restore.isPending} table={table} />
      </div>
    )
  }

  // A full table takes no more rows: Add row and Import rows are off, and the line above the grid says why.
  const full = isTableFull(detail)
  const openExport = (target: TableExportRowsTarget | null) => {
    setExportRows(target)
    setOverlay('export')
  }
  const copyLink = async () => {
    const copied = await copyInternalLink(internalDocumentLink(tablePagePath(table.id, view?.id)))
    pushToast(copied ? { body: '', title: t('page.linkCopied') }
      : { body: finder('pleaseTryAgain'), title: finder('linkCopyFailed') })
  }
  const menu: PageHeaderMenuItem[] = [
    { disabled: full, href: paths.importInto(table.id), icon: 'upload', id: 'import-rows',
      label: t('page.importRows') },
    { icon: 'download', id: 'export', label: t('page.export'), onSelect: () => openExport(null) },
    { icon: 'history', id: 'history', label: t('page.history'), onSelect: () => setOverlay('history') },
    { icon: 'link', id: 'copy-link', label: t('page.copyLink'), onSelect: copyLink },
    ...(phone ? [{ checkbox: true, checked: showAsTable, icon: 'columns' as const, id: 'show-as-table',
      label: t('page.showAsTable'), onSelect: () => setShowAsTable((current) => !current) }] : []),
    { icon: 'settings', id: 'settings', label: t('page.settings'), onSelect: () => setSettingsOpen(true) },
    { id: 'separator', kind: 'separator' },
    { icon: 'trash', id: 'delete', label: t('page.delete'), onSelect: () => setDeleting(true) },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="table-screen">
      <ScreenHeader
        actions={[
          { disabled: full, icon: 'plus', id: 'add-row', label: t('page.addRow'),
            onSelect: () => setAddRowRequest((count) => count + 1), primary: true, priority: 100 },
          { icon: 'sparkles', id: 'ask', label: t('page.ask'), onSelect: () => setAsking((open) => !open),
            pressed: asking, priority: 80 },
          { icon: 'ellipsis', id: 'more', items: menu, kind: 'menu', label: t('page.more'), priority: 60 },
        ]}
        leading={<TablesMark />}
        // Back to the list the table was opened from: Docs › Tables, or a project's Tables.
        onBack={backToList}
        rename={{ label: t('page.rename'), maxLength: 200, onRename: (name) => rename.mutate({ name }, {
          onError: (error) => pushToast({ body: '', title: tableRefusalMessage(error) }),
        }) }}
        title={table.name}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-[var(--page-gutter)] pb-3 pt-3">
        {table.description ? (
          <p className="truncate text-sm text-[color:var(--tx2)]" data-testid="table-description">{table.description}</p>
        ) : null}
        <TableViewsStrip columns={columns} detail={detail} onSelect={id => {
          if (finishEdit()) selectTab(id)
        }} selected={view} state={state} />
        {phone ? (
          <div className="flex items-center gap-2">
            <TableSearchField className="min-w-0 flex-1" state={state} />
            <button className="admin-button admin-button-secondary shrink-0" onClick={() => setAsking(true)}
              type="button">
              {t('page.ask')}
            </button>
          </div>
        ) : null}
        <TableBar detail={detail} onExport={() => openExport(null)} state={state} />
        <TableQueryPanelSlot detail={detail} onClose={() => setAsking(false)} onExportRows={openExport} open={asking}
          state={state} />
        <div className="flex min-h-0 flex-1 flex-col">
          <TableGridSlot addRowRequest={addRowRequest} detail={detail} finishEditRef={finishEditRef} onImportRows={() =>
            void openRoute(paths.importInto(table.id))} onExportRows={openExport}
          onOpenHistory={() => setOverlay('history')} showAsTable={showAsTable} state={state} />
        </div>
      </div>
      {overlay === 'export' ? (
        <TableExportDialog detail={detail} onClose={() => setOverlay(null)} state={state} target={exportRows} />
      ) : null}
      <TableHistoryDrawer detail={detail} onClose={() => setOverlay(null)} open={overlay === 'history'} state={state} />
      <TableSettingsDialog detail={detail} key={`${table.id}:${settingsOpen}`} onClose={() => setSettingsOpen(false)}
        onDelete={() => { setSettingsOpen(false); setDeleting(true) }} open={settingsOpen} />
      <DeleteTableDialog error={remove.error ? tableRefusalMessage(remove.error) : null}
        onCancel={() => { setDeleting(false); remove.reset() }}
        onConfirm={() => remove.mutate(undefined, {
          onSuccess: () => { setDeleting(false); void openRoute(paths.list) },
        })}
        open={deleting} pending={remove.isPending} table={table} />
    </div>
  )
}
