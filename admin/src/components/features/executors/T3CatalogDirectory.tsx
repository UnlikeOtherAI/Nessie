import { LoadMoreButton } from '../../shared/LoadMoreButton'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useInfiniteQuery } from '@tanstack/react-query'
import { T3SessionRowContent } from '../dev/T3SessionRow'
import type { ExecutorSessionCatalog } from '@nessie/schemas'
import { decodeT3CatalogReply, type T3CatalogQuery,
  type T3CatalogResult } from '@nessie/schemas/t3-session/catalog'
import { buildThreadListV2Items, buildThreadListV2ListItems, buildArchivedThreadGroups, Shell, SourceContracts }
  from '@nessie/t3-session-source/client'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useOverlayLayerCovered } from '../../../navigation/overlay-layer'
import { executorKeys } from '../../../facades/executors/keys'
import { createT3CatalogTransport } from '../../../facades/executors/t3-session/catalog'
import { useT3CatalogSiteAgent } from '../../../facades/executors/useT3CatalogSiteAgent'
import { joinT3CatalogPages, nextT3CatalogCursor } from '../../../lib/t3-catalog-pages'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { TabBar } from '../../primitives/TabBar'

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
  const [expanded, setExpanded] = useState(initiallyOpen)
  const [view, setView] = useState<'active' | 'archive'>('active')
  const [family, setFamily] = useState<string>()
  return <section className="min-w-0" data-t3-executor={environment.executorId} data-t3-environment={environment.environmentId}>
    <button type="button" className="admin-button admin-button-ghost w-full justify-start"
      aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{environment.label}</button>
    {expanded ? <div className="grid min-w-0 gap-2">
      <details className="text-xs text-[color:var(--tx3)]"><summary>{t('catalog.t3.sourceDetails')}</summary>
        <p className="break-all">{environment.environmentId}</p></details>
      <TabBar ariaLabel={t('catalog.t3.views')} role="radiogroup" touchTarget value={view}
        items={(['active', 'archive'] as const).map(value => ({ value, label: t(`catalog.t3.${value}`) }))}
        onChange={value => { setFamily(undefined); setView(value) }} />
      {family ? <button type="button" className="admin-button admin-button-secondary justify-self-start"
        onClick={() => setFamily(undefined)}>{t('catalog.t3.back')}</button> : null}
      <T3EnvironmentRows key={JSON.stringify([view, family])} environment={environment} home={home}
        compact={compact} view={family ? 'family' : view} threadId={family} onFamily={setFamily} />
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
  const query = useInfiniteQuery({
    queryKey: executorKeys.t3Catalog(
      context.generation, environment.executorId, environment.environmentId, view, threadId,
    ),
    gcTime: 0, placeholderData: undefined, initialPageParam: undefined as string | undefined,
    enabled: context.key !== null && !covered,
    refetchInterval: 15_000, refetchIntervalInBackground: false,
    queryFn: ({ pageParam, signal }) => transport.read({ executorId: environment.executorId,
      environmentId: environment.environmentId, view, ...(threadId ? { threadId } : {}),
      ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    getNextPageParam: (page: T3CatalogResult, _pages, _lastParam, pageParams) =>
      nextT3CatalogCursor(view, page, pageParams),
  })
  return { t, navigate, query }
}

export function environmentThreads(environment: Environment,
  joined: Extract<ReturnType<typeof joinT3CatalogPages>, { state: 'available' }>) {
  const environmentId = SourceContracts.EnvironmentId.make(environment.environmentId)
  const threads = joined.threads.map(thread => Shell.scopeThreadShell(environmentId, thread))
  const first = decodeT3CatalogReply(joined.first.reply)
  const layout = buildThreadListV2Items({ threads, environmentId, searchQuery: '', now: new Date().toISOString(),
    workingShelfEnabled: true, workingShelfExpanded: true, snoozedShelfExpanded: true, settledShelfExpanded: true })
  const items = buildThreadListV2ListItems({ ...layout, pendingTasks: [], workingShelfExpanded: true,
    snoozedShelfExpanded: true, settledShelfExpanded: true })
  const archives = first.kind === 'result' && first.method === 'orchestration.getArchivedShellSnapshot'
    ? buildArchivedThreadGroups({ snapshots: [{ environmentId, snapshot: first.result }],
      environmentLabels: { [environmentId]: environment.label }, environmentId, searchQuery: '', sortOrder: 'newest' }) : []
  return { environmentId, threads, items, archives }
}

function T3EnvironmentRows({ environment, home, compact, view, threadId, onFamily }: {
  environment: Environment; home: 'dev' | 'admin'; compact: boolean;
  view: T3CatalogQuery['view']; threadId?: string; onFamily: (threadId: string) => void;
}) {
  const { t, navigate, query } = useEnvironmentCatalog(environment, view, threadId)
  const retry = <button type="button" className="admin-button admin-button-secondary" disabled={query.isFetching}
    onClick={() => { void query.refetch() }}>{t('catalog.t3.retry')}</button>
  if (query.isPending) return <p role="status">{t('sessions.loading')}</p>
  if (query.isError) return <div role="status">{t('catalog.t3.unavailable')}{retry}</div>
  const joined = joinT3CatalogPages(query.data.pages)
  if (joined.state !== 'available') return <div role="status" data-t3-catalog-state={joined.state}>
    <p>{t(`catalog.t3.${joined.state}`)}</p>{retry}</div>
  const { environmentId, threads, items, archives } = environmentThreads(environment, joined)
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
    {view === 'archive' ? archives.map(group => <section key={group.key}>
      <h4 className="text-sm font-medium">{group.project.title}</h4><ul>{group.threads.map(thread => row(thread, false))}</ul>
    </section>) : view === 'family' ? <ul>{threads.map(thread => row(thread, false))}</ul> : <ul>
      {items.map(item => item.type === 'v2-thread' ? row(item.item.thread) : item.type === 'v2-pending' ? null : <li key={item.key}
        className="pt-3 text-xs font-medium text-[color:var(--tx3)]">
        {t(item.type === 'v2-working-shelf' ? 'catalog.t3.working'
          : item.type === 'v2-snoozed-shelf' ? 'catalog.t3.snoozed' : 'catalog.t3.settled')}
      </li>)}
    </ul>}
    {!threads.length ? <p>{t('catalog.t3.empty')}</p> : null}
    <LoadMoreButton query={query} disabled={query.isFetching}>
      {t('catalog.t3.older')}
    </LoadMoreButton>
  </div>
}
