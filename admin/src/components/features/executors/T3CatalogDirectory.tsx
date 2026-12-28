import { LoadMoreButton } from '../../shared/LoadMoreButton'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { T3SessionRowContent } from '../dev/T3SessionRow'
import type { ExecutorSessionCatalog } from '@nessie/schemas'
import { decodeT3CatalogReply, type T3CatalogQuery,
  type T3CatalogResult } from '@nessie/schemas/t3-session/catalog'
import { buildThreadListV2Items, buildThreadListV2ListItems, buildArchivedThreadGroups, Shell, SourceContracts }
  from '@nessie/t3-session-source/client'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { executorKeys } from '../../../facades/executors/keys'
import { createT3CatalogTransport } from '../../../facades/executors/t3-session/catalog'
import { useT3CatalogSiteAgent } from '../../../facades/executors/useT3CatalogSiteAgent'
import { joinT3CatalogPages, nextT3CatalogCursor } from '../../../lib/t3-catalog-pages'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { TabBar } from '../../primitives/TabBar'

const CATALOG_VIEWS = ['active', 'archive'] as const
const CATALOG_SORTS = ['newest', 'oldest'] as const
type Sort = (typeof CATALOG_SORTS)[number]

type Directory = Extract<ExecutorSessionCatalog['sections'][number], { availability: 'directory' }>
export type Environment = Directory['environments'][number]
export default function T3CatalogDirectory({ section, home = 'dev', compact = false }: {
  section: Directory; home?: 'dev' | 'admin'; compact?: boolean;
}) {
  const { t } = useTranslation('executors')
  const root = useRef<HTMLDivElement>(null)
  useT3CatalogSiteAgent(root, section.environments)
  if (!section.environments.length) return <p role="status">{t('catalog.t3.noSources')}</p>
  return <div ref={root} className="grid min-w-0 gap-3">{section.environments.map((environment, index) =>
    <T3EnvironmentCatalog key={JSON.stringify([environment.executorId, environment.environmentId])}
      environment={environment} home={home} compact={compact} initiallyOpen={index === 0} />)}</div>
}

function T3EnvironmentCatalog({ environment, home, compact, initiallyOpen }: {
  environment: Environment; home: 'dev' | 'admin'; compact: boolean; initiallyOpen: boolean;
}) {
  const { t } = useTranslation('executors')
  const key = `t3:${environment.executorId}:${environment.environmentId}`
  const [expanded, setExpanded] = useTabParam(`${key}:open`, ['open', 'closed'], initiallyOpen ? 'open' : 'closed')
  const familyParam = `${key}:family`
  const [view, setView, , update] = useTabParam(`${key}:view`, CATALOG_VIEWS, 'active', { clears: [familyParam] })
  const [, , family] = useTabParam(familyParam, [], '')
  const [sort, setSort] = useTabParam(`${key}:sort`, CATALOG_SORTS, 'newest')
  const [search, setSearch] = useState('')
  const setFamily = (id?: string) => update(params => {
    if (id) params.set(familyParam, id)
    else params.delete(familyParam)
  })
  return <section className="min-w-0" data-t3-executor={environment.executorId} data-t3-environment={environment.environmentId}>
    <button type="button" className="admin-button admin-button-ghost w-full justify-start"
      aria-expanded={expanded === 'open'} onClick={() => setExpanded(expanded === 'open' ? 'closed' : 'open')}>{environment.label}</button>
    {expanded === 'open' ? <div className="grid min-w-0 gap-2">
      <details className="text-xs text-[color:var(--tx3)]"><summary>{t('catalog.t3.sourceDetails')}</summary>
        <p className="break-all">{environment.environmentId}</p></details>
      <TabBar ariaLabel={t('catalog.t3.views')} role="radiogroup" touchTarget value={view}
        items={CATALOG_VIEWS.map(value => ({ value, label: t(`catalog.t3.${value}`) }))}
        onChange={setView} />
      {family ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={() => setFamily(undefined)}>{t('catalog.t3.back')}</button> : null}
      <T3EnvironmentRows key={JSON.stringify([view, family])} environment={environment} home={home}
        compact={compact} view={family ? 'family' : view} threadId={family ?? undefined} onFamily={setFamily}
        sort={sort} onSort={setSort} search={search} onSearch={setSearch} />
    </div> : null}
  </section>
}

export function useEnvironmentCatalog(environment: Environment, view: T3CatalogQuery['view'], threadId?: string) {
  const { t } = useTranslation('executors')
  const api = useApiClient()
  const context = useTeamContentContext()
  const covered = useOverlayLayerCovered()
  const transport = useMemo(() => createT3CatalogTransport(api, context), [api, context])
  const navigate = useOpenRoute()
  const client = useQueryClient()
  const queryKey = executorKeys.t3Catalog(
    context.generation, environment.executorId, environment.environmentId, view, threadId,
  )
  const query = useInfiniteQuery({
    queryKey,
    gcTime: 120_000, placeholderData: undefined, initialPageParam: undefined as string | undefined,
    enabled: context.key !== null && !covered,
    refetchInterval: 15_000, refetchIntervalInBackground: false,
    queryFn: ({ pageParam, signal }) => transport.read({ executorId: environment.executorId,
      environmentId: environment.environmentId, view, ...(threadId ? { threadId } : {}),
      ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    getNextPageParam: (page: T3CatalogResult, _pages, _lastParam, pageParams) =>
      nextT3CatalogCursor(view, page, pageParams),
  })
  return { t, navigate, query, restart: () => client.resetQueries({ queryKey, exact: true }) }
}

export function environmentThreads(environment: Environment,
  joined: Extract<ReturnType<typeof joinT3CatalogPages>, { state: 'available' }>, search = '', sort: Sort = 'newest') {
  const environmentId = SourceContracts.EnvironmentId.make(environment.environmentId)
  const title = search.trim().toLocaleLowerCase()
  const matching = title
    ? joined.threads.filter(thread => thread.title.toLocaleLowerCase().includes(title))
    : joined.threads
  const threads = matching.map(thread => Shell.scopeThreadShell(environmentId, thread))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  if (sort === 'oldest') threads.reverse()
  const first = decodeT3CatalogReply(joined.first.reply)
  const layout = buildThreadListV2Items({ threads, environmentId, searchQuery: '', now: new Date().toISOString(),
    workingShelfEnabled: true, workingShelfExpanded: true, snoozedShelfExpanded: true, settledShelfExpanded: true })
  const items = buildThreadListV2ListItems({ ...layout, pendingTasks: [], workingShelfExpanded: true,
    snoozedShelfExpanded: true, settledShelfExpanded: true })
  const archives = first.kind === 'result' && first.method === 'orchestration.getArchivedShellSnapshot'
    ? buildArchivedThreadGroups({
      snapshots: [{ environmentId, snapshot: { ...first.result, threads: matching, projects: joined.projects } }],
      environmentLabels: { [environmentId]: environment.label }, environmentId, searchQuery: '', sortOrder: sort }) : []
  return { environmentId, threads, items, archives }
}

function T3EnvironmentRows({ environment, home, compact, view, threadId, onFamily, sort, onSort, search, onSearch }: {
  environment: Environment; home: 'dev' | 'admin'; compact: boolean;
  view: T3CatalogQuery['view']; threadId?: string; onFamily: (threadId: string) => void;
  sort: Sort; onSort: (sort: Sort) => void; search: string; onSearch: (search: string) => void;
}) {
  const { t, navigate, query, restart } = useEnvironmentCatalog(environment, view, threadId)
  const { t: common } = useTranslation('common')
  const { t: dev } = useTranslation('dev')
  const retry = <button type="button" className="admin-button admin-button-secondary" disabled={query.isFetching}
    onClick={() => { void restart() }}>{t('catalog.t3.retry')}</button>
  if (query.isPending || (query.isFetching && !query.isFetchedAfterMount)) return <p role="status">{t('sessions.loading')}</p>
  if (query.isError) return <div role="status">{t('catalog.t3.unavailable')}{retry}</div>
  const joined = joinT3CatalogPages(query.data.pages)
  if (joined.state !== 'available') return <div role="status" data-t3-catalog-state={joined.state}>
    <p>{t(`catalog.t3.${joined.state}`)}</p>{retry}</div>
  const { environmentId, threads, items, archives } = environmentThreads(environment, joined, search, sort)
  const row = (thread: Shell.EnvironmentThreadShell, familyDoor = true) => {
    const sessionId = joined.identities.get(thread.id)!
    const organize = joined.organize.get(thread.id)
    const path = sessionCatalogPath({ source: 't3', executorId: environment.executorId, sessionId }, home)
    return <li key={JSON.stringify([environment.executorId, environmentId, thread.id])}
      className="flex min-w-0 items-start gap-2 border-b border-[color:var(--sep)] py-2">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void navigate(path)}
        aria-label={t('sessions.open', { title: thread.title })}>
        <T3SessionRowContent now={Date.now()} row={{ id: String(thread.id), title: thread.title,
          updatedAt: thread.updatedAt, machine: environment.label, status: 'ready',
          pinned: organize?.pinned ?? Boolean(thread.pinnedAt),
          snoozedUntil: (organize ? organize.snoozedUntil : thread.snoozedUntil) ?? undefined,
          group: organize?.group ?? undefined,
          slim: compact || view === 'archive', onSelect: () => void navigate(path) }} />
      </button>
      {familyDoor ? <button type="button" className="admin-button admin-button-ghost text-xs"
        onClick={() => onFamily(thread.id)}>{t('catalog.t3.family')}</button> : null}
    </li>
  }
  return <div data-t3-catalog-state="available" className="min-w-0">
    <div className="flex flex-wrap gap-2 pb-2">
      <input type="search" className="admin-input min-w-0 flex-1" aria-label={common('identitySelect.search')}
        placeholder={common('identitySelect.search')} value={search} onChange={event => onSearch(event.target.value)} />
      <select className="admin-input" aria-label={dev('ciPage.sort')} value={sort}
        onChange={event => onSort(event.target.value === 'oldest' ? 'oldest' : 'newest')}>
        {CATALOG_SORTS.map(order => <option key={order} value={order}>{dev(`ciPage.sortBy.${order}`)}</option>)}
      </select>
    </div>
    {view === 'archive' ? archives.map(group => <section key={group.key}>
      <h4 className="text-sm font-medium">{group.project.title}</h4><ul>{group.threads.map(thread => row(thread, false))}</ul>
    </section>) : view === 'family' || sort === 'oldest' ? <ul>{threads.map(thread => row(thread, view !== 'family'))}</ul> : <ul>
      {items.map(item => item.type === 'v2-thread' ? row(item.item.thread) : item.type === 'v2-pending' ? null : <li key={item.key}
        className="pt-3 text-xs font-medium text-[color:var(--tx3)]">
        {t(item.type === 'v2-working-shelf' ? 'catalog.t3.working'
          : item.type === 'v2-snoozed-shelf' ? 'catalog.t3.snoozed' : 'catalog.t3.settled')}
      </li>)}
    </ul>}
    {!threads.length ? <p role="status">{search.trim() ? common('pagination.empty') : t('catalog.t3.empty')}</p> : null}
    <LoadMoreButton query={query} disabled={query.isFetching}>
      {t('catalog.t3.older')}
    </LoadMoreButton>
  </div>
}
