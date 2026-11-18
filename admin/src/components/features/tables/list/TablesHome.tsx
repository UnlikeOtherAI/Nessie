import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TableCreateRequest, TableListItem } from '@nessie/schemas'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { TablesIcon } from '../../../../navigation/nav-items'
import { usePrewarm } from '../../../../navigation/prewarm'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { HelpRailLayout, useHelpRail } from '../../../shared/HelpRail'
import { PageBody, PageFooter } from '../../../shared/PageBody'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { CatalogueSearchInput } from '../../../shared/catalogue/CatalogueSearchInput'
import {
  isTablesGettingReady, isTablesUnavailable, tableRefusalMessage, useCreateTable, useTablesBin, useTablesList,
} from '../api'
import { NewTableDialog } from '../dialogs/NewTableDialog'
import { showsBarActions } from '../page-state'
import { TABLES_DELETED_PATH, TABLES_IMPORT_PATH, tablePagePath } from '../paths'
import { TablesFirstTime } from './TablesFirstTime'
import { TablesHelpRail } from './TablesHelpRail'
import { TablesCreateFailed, TablesGettingReady } from './TablesStates'
import { TablesTable } from './TablesTable'

/** Above this many tables the list gets a field that finds one by name. */
const SEARCH_FROM = 8

export const TablesMark = () => (
  <span className="flex h-8 w-8 shrink-0 items-center justify-center text-[color:var(--tx2)]">
    <TablesIcon className="h-5 w-5" />
  </span>
)

/**
 * Tables, the list: the team's tables, or — when it has none — what a table
 * is and how to start one. The first table also makes the team's database,
 * which this page waits for in words, and says plainly when it could not.
 * docs/plans/2026-11-17-team-databases/interface.md → "1. Tables (the list)"
 */
export const TablesHome = ({ initialHelpOpen }: { initialHelpOpen?: boolean }) => {
  const { t } = useTranslation('tables')
  const openRoute = useOpenRoute()
  const prewarm = usePrewarm()
  const help = useHelpRail('tables-home', initialHelpOpen)
  const list = useTablesList()
  const bin = useTablesBin()
  const create = useCreateTable()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [lastRequest, setLastRequest] = useState<TableCreateRequest | null>(null)
  const [search, setSearch] = useState('')
  const [pageSize, setPageSize] = usePageSizePreference('tables')
  const [requestedPage, setRequestedPage] = useState(0)

  const tables = list.data?.tables ?? []
  const gettingReady = list.data?.database === 'creating'
    || (create.isPending && isTablesGettingReady(create.failureReason))
  const createFailed = isTablesUnavailable(create.error)
    || (!create.isPending && list.data?.database === 'failed' && tables.length === 0)
  const hasDeleted = (bin.data?.deletedTables.length ?? 0) > 0

  const startCreate = (request: TableCreateRequest) => {
    setLastRequest(request)
    create.mutate(request, {
      onSuccess: (detail) => { setDialogOpen(false); void openRoute(tablePagePath(detail.table.id)) },
    })
  }
  const retry = () => { if (lastRequest) startCreate(lastRequest); else setDialogOpen(true) }
  const dialogError = create.error && !isTablesUnavailable(create.error) && !isTablesGettingReady(create.error)
    ? tableRefusalMessage(create.error) : null

  const needle = search.trim().toLocaleLowerCase()
  const shown = needle ? tables.filter((table) => table.name.toLocaleLowerCase().includes(needle)) : tables
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const pageRows = shown.slice(page * pageSize, (page + 1) * pageSize)
  const open = (table: TableListItem) => void openRoute(tablePagePath(table.id))

  const body = gettingReady ? <TablesGettingReady />
    : createFailed ? (
      <TablesCreateFailed {...(list.data?.failureCode ? { failureCode: list.data.failureCode } : {})}
        onRetry={retry} retrying={create.isPending} />
    ) : list.isPending ? <TablesTable loading onOpen={open} onPrewarm={() => undefined} tables={[]} />
      : list.isError ? <p className="text-sm text-[color:var(--tx2)]" role="alert">{tableRefusalMessage(list.error)}</p>
        : tables.length === 0 ? (
          <TablesFirstTime hasDeleted={hasDeleted} onImport={() => void openRoute(TABLES_IMPORT_PATH)}
            onNewTable={() => setDialogOpen(true)} pending={create.isPending} />
        ) : (
          <>
            {tables.length > SEARCH_FROM ? (
              <div className="max-w-sm">
                <CatalogueSearchInput ariaLabel={t('list.search')} clearLabel={t('bar.clearSearch')}
                  onChange={(text) => { setSearch(text); setRequestedPage(0) }} placeholder={t('list.search')}
                  testIdPrefix="tables" value={search} />
              </div>
            ) : null}
            {shown.length === 0 ? <p className="text-sm text-[color:var(--tx2)]">{t('list.noMatch')}</p> : (
              <TablesTable onOpen={open} onPrewarm={(table) => prewarm(tablePagePath(table.id))} tables={pageRows} />
            )}
            {hasDeleted ? (
              <Link className="justify-self-start text-sm font-medium text-[color:var(--accent)]" to={TABLES_DELETED_PATH}>
                {t('list.recentlyDeleted')}
              </Link>
            ) : null}
          </>
        )

  return (
    <HelpRailLayout onClose={() => help.setOpen(false)} onOpen={() => help.setOpen(true)} open={help.open}
      rail={<TablesHelpRail onClose={() => help.setOpen(false)} />} wide={help.wide}>
      <ScreenHeader
        actions={showsBarActions(tables.length) ? [
          { href: TABLES_IMPORT_PATH, icon: 'upload', id: 'tables-import', kind: 'link', label: t('actions.import'),
            priority: 50 },
          { icon: 'plus', id: 'tables-new', label: t('actions.newTable'), onSelect: () => setDialogOpen(true),
            primary: true, priority: 100 },
        ] : []}
        leading={<TablesMark />}
        title={t('title')}
      />
      <PageBody>{body}</PageBody>
      {tables.length > 0 && !gettingReady && !createFailed ? (
        <PageFooter>
          <PaginationFooter canNext={page < pageCount - 1} canPrevious={page > 0}
            label={t('list.range', { end: Math.min((page + 1) * pageSize, shown.length),
              start: shown.length ? page * pageSize + 1 : 0, total: shown.length })}
            onPageChange={setRequestedPage} onPageSizeChange={(size) => { setPageSize(size); setRequestedPage(0) }}
            page={page} pageCount={pageCount} pageSize={pageSize} />
        </PageFooter>
      ) : null}
      <NewTableDialog error={dialogError} onClose={() => { setDialogOpen(false); create.reset() }}
        onCreate={startCreate} open={dialogOpen && !gettingReady && !createFailed} pending={create.isPending} />
    </HelpRailLayout>
  )
}
