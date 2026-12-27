import { Trans, useTranslation } from 'react-i18next'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Skeleton } from '../../../primitives/Skeleton'
import { useTable, useTableImport } from '../api'
import { useTablesPaths } from '../paths'
import { formatCount } from '../present'
import { TablesReadFailed } from '../TablesReadFailed'
import { importFailureSentence } from './import-failure'
import { ImportSkippedRows } from './ImportSkippedRows'

const strong = <strong className="font-semibold text-[color:var(--tx)]" />

/**
 * Steps 3 and 4: Importing… with the bar and "1,500 of 4,340 rows", then Done
 * with the counts, the skipped rows and Open table. The import's id is in the
 * address, so a reload picks the progress up again.
 * docs/plans/2026-11-17-team-databases/interface.md → "6. Import"
 */
export const ImportProgressStep = ({ importId, maxRows }: { importId: string; maxRows: number }) => {
  const { t } = useTranslation('tablesTransfer')
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const progress = useTableImport(importId)
  const imported = progress.data
  const table = useTable(imported?.tableId)
  if (progress.isError) return <TablesReadFailed query={progress} />
  if (!imported) return <Skeleton variant="list" />
  const inserted = Math.max(0, imported.rowsDone - imported.rowsSkipped)
  const openTable = inserted > 0 || imported.state === 'done' ? (
    <div>
      <button className="admin-button admin-button-primary" type="button"
        onClick={() => void openRoute(paths.table(imported.tableId))}>
        {t('import.done.open')}
      </button>
    </div>
  ) : null

  if (imported.state === 'queued' || imported.state === 'running') {
    const total = Math.max(imported.rowsTotal, 1)
    const percent = Math.min(100, Math.round((imported.rowsDone / total) * 100))
    return (
      <section aria-labelledby="table-import-progress" className="grid gap-3 sm:max-w-xl" data-testid="import-progress">
        <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-progress">
          {t('import.progress.title')}
        </h2>
        <div aria-label={t('import.progress.title')} aria-valuemax={imported.rowsTotal} aria-valuemin={0}
          aria-valuenow={imported.rowsDone} role="progressbar"
          className="h-2 w-full overflow-hidden rounded-full bg-[color:var(--overlay)]">
          <div className="h-full rounded-full bg-[color:var(--accent)] transition-[width] duration-300"
            style={{ width: `${percent}%` }} />
        </div>
        <p className="text-sm tabular-nums text-[color:var(--tx)]">
          {t('import.progress.rows', { count: imported.rowsTotal, done: formatCount(imported.rowsDone),
            formatted: formatCount(imported.rowsTotal) })}
        </p>
        <p className="text-sm text-[color:var(--tx2)]">{t('import.progress.leave')}</p>
      </section>
    )
  }

  if (imported.state === 'failed') {
    return (
      <section className="grid gap-3 sm:max-w-xl" data-testid="import-failed">
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {importFailureSentence(imported.failure?.code ?? null, imported.failure?.count,
            table.data?.limits.maxRows ?? maxRows)}
        </p>
        {inserted > 0 ? (
          <p className="text-sm text-[color:var(--tx2)]">
            {t('import.failure.partly', { count: inserted, formatted: formatCount(inserted) })}
          </p>
        ) : null}
        {openTable}
      </section>
    )
  }

  return (
    <section aria-labelledby="table-import-done" className="grid gap-3" data-testid="import-done">
      <h2 className="text-lg font-semibold text-[color:var(--tx)]" id="table-import-done">{t('import.done.title')}</h2>
      {table.isError ? <TablesReadFailed query={table} /> : table.data ? (
        <p className="text-sm text-[color:var(--tx2)]">
          <Trans components={{ strong }} count={inserted} i18nKey="import.done.imported" ns="tablesTransfer"
            values={{ formatted: formatCount(inserted), name: table.data.table.name }} />
        </p>
      ) : <Skeleton variant="list" />}
      {imported.rowsSkipped > 0 ? (
        <>
          <p className="text-sm text-[color:var(--tx2)]">
            <Trans components={{ strong }} count={imported.rowsSkipped} i18nKey="import.done.skipped"
              ns="tablesTransfer" values={{ formatted: formatCount(imported.rowsSkipped) }} />
          </p>
          <ImportSkippedRows columns={table.data?.columns ?? []} imported={imported} />
        </>
      ) : null}
      {openTable}
    </section>
  )
}
