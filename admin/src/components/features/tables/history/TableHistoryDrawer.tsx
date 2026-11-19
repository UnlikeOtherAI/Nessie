import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableDetailResponse } from '@nessie/schemas'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useToasts } from '../../../../providers/ToastProvider'
import { Sheet } from '../../../overlays/Sheet'
import { Icon } from '../../../primitives/icons'
import { Skeleton } from '../../../primitives/Skeleton'
import { tableRefusalMessage, useRestoreColumn, useTableHistory, useWriteTableRows } from '../api'
import { restoreRequests } from '../grid/row-selection'
import { useTablesPaths } from '../paths'
import { actorName } from '../present'
import type { TableQueryState } from '../useTableQueryState'
import { HistoryEntryRow } from './HistoryEntryRow'
import { historySentence, type HistorySentence } from './history-sentence'
import { historyWhen } from './history-when'
import { useHistoryNames } from './useHistoryNames'

type TableHistoryDrawerProps = {
  detail: TableDetailResponse
  state: TableQueryState
  open: boolean
  onClose: () => void
}

/**
 * History: a drawer on the right listing the table's changes, newest first, a
 * page at a time by cursor. Show these rows filters the grid to the rows a
 * change touched; Restore puts back deleted rows or a removed column.
 * docs/plans/2026-11-17-team-databases/interface.md → "8. History and Recently deleted"
 */
export const TableHistoryDrawer = ({ detail, onClose, open, state }: TableHistoryDrawerProps) => {
  const { i18n, t } = useTranslation('tablesTransfer')
  const { t: grid } = useTranslation('tablesGrid')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const yesNo = useMemo(() => ({ yes: grid('grid.yes'), no: grid('grid.no') }), [grid])
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const { pushToast } = useToasts()
  const history = useTableHistory(detail.table.id, open)
  const entries = useMemo(() => history.data?.pages.flatMap((page) => page.entries) ?? [], [history.data])
  const names = useHistoryNames(detail, entries, locale, yesNo)
  const write = useWriteTableRows(detail.table.id)
  const restoreColumn = useRestoreColumn(detail.table.id)
  const [restoring, setRestoring] = useState<number | null>(null)

  const showRows = (sentence: HistorySentence) => {
    if (!sentence.showRows) return
    state.setSummary(null)
    state.setWhere(sentence.showRows.where)
    state.setSearch(sentence.showRows.search ?? '')
    onClose()
  }
  const restore = async (seq: number, sentence: HistorySentence) => {
    if (!sentence.restore) return
    setRestoring(seq)
    try {
      if (sentence.restore.kind === 'column') {
        await restoreColumn.mutateAsync(sentence.restore.columnId)
      } else {
        for (const request of restoreRequests(detail.table.key, sentence.restore.ids)) await write.mutateAsync(request)
      }
      pushToast({ body: '', title: t('history.restored') })
    } catch (error) {
      pushToast({ body: '', title: tableRefusalMessage(error) })
    } finally {
      setRestoring(null)
    }
  }

  return (
    <Sheet onClose={onClose} open={open} side="right" size="md" title={t('history.title')}>
      <div className="flex min-h-0 flex-1 flex-col bg-[color:var(--main)]" data-testid="table-history">
        <div className="flex items-center gap-2 border-b border-[color:var(--sep)] px-4 py-2">
          <h2 className="min-w-0 flex-1 text-base font-semibold text-[color:var(--tx)]">{t('history.title')}</h2>
          <button aria-label={t('history.close')} className="inline-flex h-11 w-11 items-center justify-center
            rounded-[var(--radius-sm)] text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]" onClick={onClose}
          type="button">
            <Icon name="x" size="sm" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {history.isPending ? <div className="py-4"><Skeleton variant="list" /></div> : null}
          {history.isError ? (
            <p className="py-4 text-sm text-[color:var(--tx2)]" role="alert">{tableRefusalMessage(history.error)}</p>
          ) : null}
          {history.isSuccess && entries.length === 0 ? (
            <p className="py-4 text-sm text-[color:var(--tx2)]">{t('history.empty')}</p>
          ) : null}
          <ul>
            {entries.map((entry) => {
              const sentence = historySentence(entry, { ...names, actor: actorName(entry.actor), locale, yesNo,
                blank: t('history.blank'), aRow: t('history.aRow'), aColumn: t('history.aColumn') })
              return (
                <HistoryEntryRow key={entry.seq} onOpenRow={(rowId) => void openRoute(paths.row(detail.table.id,
                  rowId))} onRestore={() => void restore(entry.seq, sentence)} onShowRows={() => showRows(sentence)}
                restoring={restoring === entry.seq} rowOpens={Boolean(sentence.rowId
                  && names.rowName(sentence.rowId))} sentence={sentence} when={historyWhen(entry.at, locale)} />
              )
            })}
          </ul>
          {history.hasNextPage ? (
            <div className="py-3">
              <button aria-busy={history.isFetchingNextPage} className="admin-button admin-button-secondary"
                disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()} type="button">
                {t('history.earlier')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </Sheet>
  )
}
