import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TableListItem } from '@nessie/schemas'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { DataTable } from '../../../shared/DataTable'
import { PageBody } from '../../../shared/PageBody'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { tableRefusalMessage, useEmptyTablesBin, useRestoreTable, useTablesBin } from '../api'
import { TABLES_PATH } from '../paths'
import { actorName, formatDay, restorableUntil } from '../present'
import { TablesMark } from '../TablesIcon'
import { TablesReadFailed } from '../TablesReadFailed'

/**
 * Recently deleted: every deleted table, who deleted it and when, until when
 * it can be restored, and Restore. Organisation owners and admins can also
 * delete them all for good, which is asked twice because nothing undoes it.
 * docs/plans/2026-11-17-team-databases/interface.md → "8. History and Recently deleted"
 */
export const TablesBinScreen = () => {
  const { t } = useTranslation('tables')
  const openRoute = useOpenRoute()
  const bin = useTablesBin()
  const restore = useRestoreTable()
  const empty = useEmptyTablesBin()
  const canEmpty = useIsOrganizationAdmin()
  const [asking, setAsking] = useState<'first' | 'second' | null>(null)
  const tables = bin.data?.deletedTables ?? []
  const deletedAt = (table: TableListItem) => table.deletedAt ?? table.updatedAt

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader leading={<TablesMark />} onBack={() => void openRoute(TABLES_PATH)} title={t('bin.title')} />
      <PageBody>
        {bin.isError ? <TablesReadFailed query={bin} /> : (
          <DataTable
            columns={[
              { key: 'name', header: t('bin.name'), render: (table) => (
                <div className="grid min-w-0 gap-0.5">
                  <span className="truncate font-medium text-[color:var(--tx)]">{table.name}</span>
                  <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">
                    {t('bin.deletedLine', { date: formatDay(deletedAt(table)), name: actorName(table.deletedByDisplay),
                      until: formatDay(restorableUntil(deletedAt(table))) })}
                  </span>
                </div>
              ) },
              { key: 'who', header: t('bin.deletedBy'), hideWhenNarrow: true, width: '11rem',
                render: (table) => <span className="text-sm text-[color:var(--tx2)]">{actorName(table.deletedByDisplay)}</span> },
              { key: 'when', header: t('bin.deletedAt'), hideWhenNarrow: true, width: '10rem',
                render: (table) => <span className="text-sm text-[color:var(--tx2)]">{formatDay(deletedAt(table))}</span> },
              { key: 'until', header: t('bin.until'), hideWhenNarrow: true, width: '12rem',
                render: (table) => <span className="text-sm text-[color:var(--tx2)]">
                  {formatDay(restorableUntil(deletedAt(table)))}
                </span> },
              { key: 'restore', header: t('bin.restore'), headerSrOnly: true, width: '8rem', align: 'right',
                render: (table) => (
                  <button aria-busy={restore.isPending && restore.variables === table.id}
                    className="admin-button admin-button-secondary" disabled={restore.isPending}
                    onClick={() => restore.mutate(table.id)} type="button">
                    {t('bin.restore')}
                  </button>
                ) },
            ]}
            empty={t('bin.nothing')}
            expandable={false}
            label={t('bin.title')}
            layout="fixed"
            loading={bin.isPending}
            rowKey={(table) => table.id}
            rows={tables}
          />
        )}
        {canEmpty && bin.isSuccess && tables.length > 0 ? (
          <button className="admin-button admin-button-secondary justify-self-start text-[color:var(--danger-text)]"
            onClick={() => setAsking('first')} type="button">
            {t('bin.emptyAll')}
          </button>
        ) : null}
        {restore.error ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {tableRefusalMessage(restore.error)}
        </p> : null}
      </PageBody>
      <ConfirmDialog
        confirmLabel={t('bin.emptyContinue')}
        destructive
        onCancel={() => setAsking(null)}
        onConfirm={() => setAsking('second')}
        open={asking === 'first'}
        title={t('bin.emptyFirst', { count: tables.length })}
      />
      <ConfirmDialog
        body={empty.error ? tableRefusalMessage(empty.error) : undefined}
        confirmLabel={t('bin.emptyConfirm')}
        destructive
        onCancel={() => { setAsking(null); empty.reset() }}
        onConfirm={() => empty.mutate(undefined, { onSuccess: () => setAsking(null) })}
        open={asking === 'second'}
        pending={empty.isPending}
        title={t('bin.emptySecond')}
      />
    </div>
  )
}
