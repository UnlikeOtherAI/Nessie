import { lazy, Suspense, useMemo, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { nativeSessionCatalogKey, type NativeSessionCatalogRow } from '@nessie/schemas'
import { useDevFeatures } from '../../../facades/executors/dev-features'
import { useDevTasks } from '../../../facades/executors/dev-tasks'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { useTabParam } from '../../../navigation/useTabParam'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useNow } from '../../../hooks/useNow'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { collectT3Sessions, partitionT3Sessions, t3EmptyReason, t3IncompleteHosts } from '../../../lib/recent-t3-sessions'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { TabBar } from '../../primitives/TabBar'
import { DataTable } from '../../shared/DataTable'
import { QueryState } from '../../shared/QueryState'
import { Section } from '../../shared/PageBody'
import {
  localT3SessionPath,
  toUnifiedT3Row,
  type UnifiedSessionRow,
} from '../dev/T3SessionRow'
import { T3PartitionedSessionList, UnifiedChronologicalSessionList } from '../dev/T3SessionList'
import { SessionCatalogSidebar, toUnifiedNativeRow, type SessionCatalogSidebarHost } from './SessionCatalogSidebar'
import { LocalT3Sessions, SessionReadError } from './LocalT3Sessions'
import { RetainedImportDoorway } from './RetainedImportDoorway'
import { useRetainedImportSiteAgent } from '../../../facades/executors/useRetainedImportSiteAgent'

const SOURCES = ['all', 't3', 'codex', 'claude'] as const
const T3CatalogDirectory = lazy(() => import('./T3CatalogDirectory'))
const ExecutionIssuerDoorway = lazy(() => import('./ExecutionIssuerDoorway'))
const CLEARS = ['cursor', 'pageSource', 'page'] as const
export const useSessionSourceFilter = () => useTabParam('source', SOURCES, 'all', { clears: CLEARS })

/** One list for Dev, the sidebar and a computer's Sessions tab. */
export const ExecutorSessionCatalog = ({ executorId, home = 'admin', rowActions, rowDetail, sidebar, windows }: {
  executorId?: string
  home?: 'admin' | 'dev'
  rowActions?: (row: NativeSessionCatalogRow) => ReactNode
  rowDetail?: (row: NativeSessionCatalogRow) => ReactNode
  sidebar?: SessionCatalogSidebarHost
  windows?: boolean
}) => {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const navigate = useOpenRoute()
  const { otherSessions } = useDevFeatures()
  const [chosenSource, setSource] = useSessionSourceFilter()
  const source = otherSessions ? chosenSource : 't3'
  const now = useNow(15_000)
  const toolsRoot = useRef<HTMLDivElement>(null)
  useRetainedImportSiteAgent(toolsRoot, sidebar ? undefined : executorId, source)
  const isDevWork = home === 'dev' && !executorId
  const includesT3 = source === 'all' || source === 't3'
  // T3's rows have their own read; the catalog adds other programs' and a computer's imported history.
  const list = useDevTasks(sidebar ? 'all' : source, executorId, otherSessions || (!sidebar && !isDevWork))
  const { query: localT3 } = useLocalT3Sessions(executorId, !isDevWork || includesT3 || Boolean(sidebar))
  const untitled = t('localT3.untitled')
  const emptyT3 = t3EmptyReason(localT3.data ?? [])
  const incompleteT3 = t3IncompleteHosts(localT3.data ?? [])
  const showT3Notice = includesT3 && !localT3.isError && Boolean(localT3.data && emptyT3 !== 'empty')
  const t3Notice = localT3.isError ? t('sessions.error') : emptyT3 === 'off'
    ? dev('nav.t3Off') : t(`localT3.${emptyT3}`)

  const t3All = useMemo(
    () => (localT3.data ? collectT3Sessions(localT3.data, now) : []),
    [localT3.data, now],
  )
  const t3Partition = useMemo(
    () => (localT3.data ? partitionT3Sessions(localT3.data, now) : null),
    [localT3.data, now],
  )

  const hasT3 = t3All.length > 0
  const hasNative = list.tasks.length > 0
  const distinctSources = useMemo(() => {
    const set = new Set<string>()
    if (t3All.length > 0) set.add('t3')
    for (const task of list.tasks) set.add(task.source)
    return set.size
  }, [list.tasks, t3All.length])
  const hasMultipleSources = distinctSources > 1

  const unifiedRows: UnifiedSessionRow[] = useMemo(() => {
    if (!isDevWork) return []
    const rows: UnifiedSessionRow[] = []
    if (source === 'all' || source === 't3') {
      for (const session of t3All) {
        if (!['active', 'pinned', 'working'].includes(session.section)) continue
        rows.push(toUnifiedT3Row(session, {
          sourceLabel: hasMultipleSources ? t('catalog.sources.t3') : undefined,
          untitled,
          onOpen: item => void navigate(localT3SessionPath(item.executorId, item.id)),
        }))
      }
    }
    if (source !== 't3') {
      for (const task of list.tasks) {
        const identity = { executorId: task.computerId, sessionId: task.id, source: task.source }
        rows.push(toUnifiedNativeRow(
          task,
          () => void navigate(sessionCatalogPath(identity, home)),
          hasMultipleSources ? t(`catalog.sources.${task.source}`) : undefined,
        ))
      }
    }
    return rows.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  }, [hasMultipleSources, home, isDevWork, list.tasks, navigate, source, t, t3All, untitled])

  const filter = (
    <TabBar
      ariaLabel={t('catalog.source')}
      role="radiogroup"
      touchTarget
      items={SOURCES.map(value => ({ value, label: t(`catalog.sources.${value}`) }))}
      onChange={setSource}
      value={source}
    />
  )

  // Refetch only replays the pages that succeeded. An interrupted continuation
  // needs the next cursor again, with all earlier pages still on screen.
  const pageFailed = list.query.isFetchNextPageError
  const retryCatalog = () => {
    if (pageFailed) {
      if (!list.loadingMore) list.loadMore()
    } else void list.query.refetch()
  }
  if (sidebar) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-session-catalog="sidebar">
        <SessionCatalogSidebar
          host={sidebar}
          otherSessions={otherSessions}
          sections={list.sections}
          tasks={list.tasks}
          query={{ isPending: list.query.isPending, isError: list.query.isError, onRetry: retryCatalog }}
          now={now}
          more={list.hasMore ? { busy: list.loadingMore, onPress: list.loadMore } : undefined}
        />
      </div>
    )
  }

  const sections = list.sections.filter(section => section.source === 't3'
    ? section.availability === 'directory' && section.environments.length > 0
    : !isDevWork)
  const t3Status = (
    <p role="status" className="text-sm text-[color:var(--tx2)]">
      {!localT3.data ? t('sessions.loading')
        : !isDevWork && !localT3.data.length ? t('sessions.empty')
          : emptyT3 === 'off' ? dev('nav.t3Off') : t(`localT3.${emptyT3}`)}
    </p>
  )
  // A shared computer may have no private feed for this reader. A returned
  // feed owns its own switch and status, even when it has no snapshot yet.
  const missingStatus = includesT3 && !sections.length && !hasT3 && !localT3.isError && !pageFailed
  const noComputerFeed = executorId && localT3.isSuccess && !localT3.data.length

  // Work combines two independent reads. Keep the rows that did load and
  // retry only the missing source (or the interrupted page of that source).
  const failedT3 = includesT3 && localT3.isError
  const failedReported = source !== 't3' && list.query.isError
  const retryFailed = () => {
    if (failedT3) void localT3.refetch()
    if (failedReported) retryCatalog()
  }
  const loadMore = list.hasMore && !pageFailed ? (
    <button className="admin-button admin-button-secondary justify-self-start"
      disabled={list.loadingMore} onClick={list.loadMore} type="button">
      {t('catalog.more')}
    </button>
  ) : null

  return (
    <div ref={toolsRoot} className="grid min-w-0 gap-6" data-session-catalog={executorId ?? 'all'}>
      {otherSessions ? filter : null}
      {!isDevWork && includesT3
        ? <LocalT3Sessions executorId={executorId} key={executorId} /> : null}
      {executorId && includesT3 ? (
        <Suspense fallback={<p>{t('sessions.loading')}</p>}>
          <ExecutionIssuerDoorway executorId={executorId} windows={windows} />
        </Suspense>
      ) : null}
      {includesT3
        ? <RetainedImportDoorway executorId={executorId} onOpen={() => setSource('t3')} /> : null}

      {isDevWork ? (
        <div className="grid min-w-0 gap-4">
          {failedT3 || failedReported ? <SessionReadError onRetry={retryFailed} /> : null}
          {source === 't3' || (source === 'all' && hasT3 && !hasNative) ? (
            t3Partition && t3Partition.all.length > 0 ? (
              <T3PartitionedSessionList
                partition={t3Partition}
                now={now}
                untitled={untitled}
                onOpenSession={item => void navigate(localT3SessionPath(item.executorId, item.id))}
              />
            ) : failedT3 || showT3Notice ? null : (
              <p role="status" className="text-sm text-[color:var(--tx2)]">
                {!localT3.data ? t('sessions.loading') : t('localT3.empty')}
              </p>
            )
          ) : source === 'all' && t3Partition && hasT3 ? (
            <T3PartitionedSessionList partition={t3Partition} now={now} untitled={untitled} mixedRows={unifiedRows}
              onOpenSession={item => void navigate(localT3SessionPath(item.executorId, item.id))} />
          ) : unifiedRows.length > 0 ? (
            <UnifiedChronologicalSessionList rows={unifiedRows} now={now} />
          ) : failedT3 || failedReported ? null : list.query.isPending || (includesT3 && localT3.isPending) ? (
            <p role="status" className="text-sm text-[color:var(--tx2)]">{t('sessions.loading')}</p>
          ) : (
            showT3Notice ? null : <p className="text-sm text-[color:var(--tx2)]">{dev('home.nothing')}</p>
          )}
          {showT3Notice ? <div role="status" className="grid justify-items-start gap-2 text-sm">
            <p>{t3Notice}</p>
            {incompleteT3.length ? <p>{incompleteT3.map(host => host.label).join(', ')}</p> : null}
            <div className="flex flex-wrap gap-2">
              <button type="button" className="admin-button admin-button-secondary" disabled={localT3.isFetching}
                onClick={() => { void localT3.refetch() }}>{t('catalog.t3.retry')}</button>
              <button type="button" className="admin-button admin-button-secondary"
                onClick={() => void navigate('/dev/machines')}>{dev('machines.title')}</button>
            </div>
          </div> : null}
          {source !== 't3' && !failedReported ? loadMore : null}
        </div>
      ) : (
        <QueryState query={{ ...list.query, isError: list.query.isError && !pageFailed }}
          loadingLabel={t('sessions.loading')} errorLabel={t('sessions.error')}>
          {() => (
            <>
              {missingStatus && !executorId ? t3Status : null}
              {missingStatus && noComputerFeed ? (
                <p role="status" className="text-sm text-[color:var(--tx2)]">
                  {t(source === 't3' ? 'catalog.emptyReported' : 'sessions.computerEmpty')}
                </p>
              ) : null}
              {sections.map(section => (
                <Section key={section.source} title={t(`catalog.sources.${section.source}`)}>
                  {section.availability === 'unavailable' ? (
                    <p role="status" className="text-sm text-[color:var(--tx2)]">{t('catalog.t3Unavailable')}</p>
                  ) : section.availability === 'directory' ? (
                    <Suspense fallback={<p>{t('sessions.loading')}</p>}>
                      <T3CatalogDirectory section={section} home={home} />
                    </Suspense>
                  ) : (
                    <>
                      <p className="text-sm text-[color:var(--tx3)]">{t('catalog.reported')}</p>
                      <DataTable<NativeSessionCatalogRow>
                        columns={[
                          {
                            key: 'title',
                            header: t('sessions.title'),
                            render: row => (
                              <span className="block min-w-0">
                                <span className="block truncate font-medium" title={row.title}>{row.title}</span>
                                <span className="block truncate text-sm text-[color:var(--tx3)]">
                                  {[
                                    executorId ? null : row.executorLabel,
                                    t(`catalog.sources.${row.source}`),
                                    row.shared ? t('sessions.shared') : t('sessions.yours'),
                                  ].filter(Boolean).join(' · ')}
                                </span>
                                <span className="block text-sm text-[color:var(--tx2)]">{sessionStatusSentence(row.status).label}</span>
                                {row.pending ? (
                                  <span className="block text-sm text-[color:var(--tx2)]">
                                    {dev(row.pending.answerable ? `row.pending.${row.pending.kind}` : 'row.pendingElsewhere',
                                      { program: t(`catalog.sources.${row.source}`) })}
                                  </span>
                                ) : null}
                                {rowDetail?.(row)}
                              </span>
                            ),
                          },
                          ...(rowActions ? [{ key: 'actions', header: t('catalog.actions'), render: rowActions }] : []),
                        ]}
                        empty={<p>{t('catalog.emptyReported')}</p>}
                        expandable={false}
                        label={t('catalog.list', { source: t(`catalog.sources.${section.source}`) })}
                        layout="fixed"
                        onRowClick={row => void navigate(sessionCatalogPath(row, home))}
                        rowActionLabel={row => t('sessions.open', { title: row.title })}
                        rowKey={nativeSessionCatalogKey}
                        rows={section.rows}
                      />
                    </>
                  )}
                </Section>
              ))}
              {pageFailed ? <SessionReadError onRetry={retryCatalog} /> : loadMore}
            </>
          )}
        </QueryState>
      )}
    </div>
  )
}
