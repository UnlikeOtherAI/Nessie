import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { TableCreateRequest, TableListItem } from '@nessie/schemas'
import { usePageSizePreference } from '../../../../facades/pagination/usePageSizePreference'
import { useProjects } from '../../../../facades/projects/hooks'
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
import { TABLES_DELETED_PATH, useTablesPaths } from '../paths'
import { TablesMark } from '../TablesIcon'
import { TablesFirstTime } from './TablesFirstTime'
import { TablesHelpRail } from './TablesHelpRail'
import { TablesProjectEmpty } from './TablesProjectEmpty'
import { TablesReadFailed } from '../TablesReadFailed'
import { TablesCreateFailed, TablesGettingReady } from './TablesStates'
import { TablesTable } from './TablesTable'

/** Above this many tables the list gets a field that finds one by name. */
const SEARCH_FROM = 8

/**
 * Tables, the list, in Docs: the team's tables, or — when it has none — what
 * a table is and how to start one. Opened from a project's Docs it lists that
 * project's tables only, and a new table starts as the project's. The first
 * table also makes the team's database, which this page waits for in words,
 * and says plainly when it could not.
 * docs/plans/2026-11-17-team-databases/interface.md → "1. Tables (the list)"
 */
export const TablesHome = ({ initialHelpOpen }: { initialHelpOpen?: boolean }) => {
  const { t } = useTranslation('tables')
  const openRoute = useOpenRoute()
  const paths = useTablesPaths()
  const { projectId } = paths
  const projects = useProjects(Boolean(projectId))
  const projectName = projectId ? projects.data?.find((project) => project.id === projectId)?.name : undefined
  const prewarm = usePrewarm()
  const help = useHelpRail('tables-home', initialHelpOpen)
  const list = useTablesList()
  const bin = useTablesBin()
  const create = useCreateTable()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [pageSize, setPageSize] = usePageSizePreference('tables')
  const [requestedPage, setRequestedPage] = useState(0)

  const listed = list.data?.tables ?? []
  // A project's list is the explicit filter its Docs asks for; the team's shows every table the reader may use.
  const tables = projectId ? listed.filter((table) => table.project?.id === projectId) : listed
  const gettingReady = (!list.isError && list.data?.database === 'creating')
    || (create.isPending && isTablesGettingReady(create.failureReason))
  const createUnavailable = isTablesUnavailable(create.error)
  const setupFailed = !list.isError && !create.isPending && list.data?.database === 'failed' && listed.length === 0
  const createFailed = createUnavailable || setupFailed
  const hasDeleted = (bin.data?.deletedTables.length ?? 0) > 0

  const startCreate = (request: TableCreateRequest) => {
    create.mutate(request, {
      onSuccess: (detail) => { setDialogOpen(false); void openRoute(paths.table(detail.table.id)) },
    })
  }
  // A failed setup can outlive the tab that submitted it. Only replay a refusal we still own.
  const retryCreate = () => {
    if (createUnavailable && create.variables) startCreate(create.variables)
    else setDialogOpen(true)
  }
  const retryList = () => {
    void list.refetch()
    if (bin.isError && !bin.isFetching) void bin.refetch()
  }
  const dialogError = create.error && !createUnavailable && !isTablesGettingReady(create.error)
    ? tableRefusalMessage(create.error) : null

  const needle = search.trim().toLocaleLowerCase()
  const shown = needle ? tables.filter((table) => table.name.toLocaleLowerCase().includes(needle)) : tables
  const pageCount = Math.max(1, Math.ceil(shown.length / pageSize))
  const page = Math.min(requestedPage, pageCount - 1)
  const pageRows = shown.slice(page * pageSize, (page + 1) * pageSize)
  const open = (table: TableListItem) => void openRoute(paths.table(table.id))

  const body = gettingReady ? <TablesGettingReady />
    : createFailed ? (
      <TablesCreateFailed {...(list.data?.failureCode ? { failureCode: list.data.failureCode } : {})}
        onRetry={retryCreate} retrying={create.isPending} />
    ) : list.isPending ? <TablesTable loading onOpen={open} onPrewarm={() => undefined} tables={[]} />
      : list.isError ? <TablesReadFailed onRetry={retryList} query={list} />
        : tables.length === 0 ? (projectId ? (
          <TablesProjectEmpty onImport={() => void openRoute(paths.import)} onNewTable={() => setDialogOpen(true)}
            pending={create.isPending} />
        ) : (
          <TablesFirstTime hasDeleted={hasDeleted} onImport={() => void openRoute(paths.import)}
            onNewTable={() => setDialogOpen(true)} pending={create.isPending} />
        )) : (
          <>
            {tables.length > SEARCH_FROM ? (
              <div className="max-w-sm">
                <CatalogueSearchInput ariaLabel={t('list.search')} clearLabel={t('bar.clearSearch')}
                  onChange={(text) => { setSearch(text); setRequestedPage(0) }} placeholder={t('list.search')}
                  testIdPrefix="tables" value={search} />
              </div>
            ) : null}
            {shown.length === 0 ? <p className="text-sm text-[color:var(--tx2)]">{t('list.noMatch')}</p> : (
              <TablesTable onOpen={open} onPrewarm={(table) => prewarm(paths.table(table.id))} tables={pageRows} />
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
          { href: paths.import, icon: 'upload', id: 'tables-import', kind: 'link', label: t('actions.import'),
            priority: 50 },
          { icon: 'plus', id: 'tables-new', label: t('actions.newTable'), onSelect: () => setDialogOpen(true),
            primary: true, priority: 100 },
        ] : []}
        leading={<TablesMark />}
        // On a wide layout the way back to Docs, which the rail no longer offers a row for.
        onBack={() => void openRoute(projectId ? `/projects/${encodeURIComponent(projectId)}/docs` : '/knowledge-base')}
        subtitle={projectName}
        title={t('title')}
      />
      <PageBody>
        {body}
        {list.isSuccess && !gettingReady && !createFailed && bin.isError
          ? <TablesReadFailed label={t('list.recentlyDeleted')} query={bin} /> : null}
      </PageBody>
      {list.isSuccess && tables.length > 0 && !gettingReady && !createFailed ? (
        <PageFooter>
          <PaginationFooter canNext={page < pageCount - 1} canPrevious={page > 0}
            label={t('list.range', { end: Math.min((page + 1) * pageSize, shown.length),
              start: shown.length ? page * pageSize + 1 : 0, total: shown.length })}
            onPageChange={setRequestedPage} onPageSizeChange={(size) => { setPageSize(size); setRequestedPage(0) }}
            page={page} pageCount={pageCount} pageSize={pageSize} />
        </PageFooter>
      ) : null}
      <NewTableDialog error={dialogError} initialProjectId={projectId} key={projectId ?? 'team'} onClose={() => { setDialogOpen(false); create.reset() }}
        onCreate={startCreate} open={dialogOpen && !gettingReady && !createUnavailable} pending={create.isPending} />
    </HelpRailLayout>
  )
}
