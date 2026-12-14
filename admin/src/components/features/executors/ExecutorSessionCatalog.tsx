import { lazy, Suspense, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { nativeSessionCatalogKey, type NativeSessionCatalogRow } from '@nessie/schemas'
import { useDevTasks } from '../../../facades/executors/dev-tasks'
import { useTabParam } from '../../../navigation/useTabParam'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useNow } from '../../../hooks/useNow'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { groupDevTasks } from '../../../lib/dev-work'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { TabBar } from '../../primitives/TabBar'
import { DataTable } from '../../shared/DataTable'
import { QueryState } from '../../shared/QueryState'
import { Section } from '../../shared/PageBody'
import { DevSessionLabel } from '../dev/DevSessionLabel'
import { SessionCatalogSidebar, type SessionCatalogSidebarHost } from './SessionCatalogSidebar'
import { LocalT3Sessions } from './LocalT3Sessions'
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
  const [source, setSource] = useSessionSourceFilter()
  const now = useNow(15_000)
  const toolsRoot = useRef<HTMLDivElement>(null)
  useRetainedImportSiteAgent(toolsRoot, sidebar ? undefined : executorId, source)
  const list = useDevTasks(source, executorId)
  const filter = <TabBar ariaLabel={t('catalog.source')} role="radiogroup" touchTarget
      items={SOURCES.map(value => ({ value, label: t(`catalog.sources.${value}`) }))}
      onChange={setSource} value={source} />
  if (sidebar) return <div className="flex min-h-0 flex-1 flex-col" data-session-catalog="sidebar">
    <SessionCatalogSidebar host={sidebar} sections={list.sections} tasks={list.tasks} query={list.query} now={now}
      more={list.hasMore ? { busy: list.loadingMore, onPress: list.loadMore } : undefined} />
  </div>
  const devGroups = home === 'dev' ? groupDevTasks(list.tasks) : null
  const sections = list.sections.filter(section => section.source === 't3'
    ? section.availability === 'directory' && section.environments.length > 0
    : !devGroups)
  return <div ref={toolsRoot} className="grid min-w-0 gap-6" data-session-catalog={executorId ?? 'all'}>
    {filter}
    {source === 'all' || source === 't3' ? <LocalT3Sessions executorId={executorId} key={executorId} /> : null}
    {executorId && (source === 'all' || source === 't3') ? <Suspense fallback={<p>{t('sessions.loading')}</p>}>
      <ExecutionIssuerDoorway executorId={executorId} windows={windows} />
    </Suspense> : null}
    {source === 'all' || source === 't3'
      ? <RetainedImportDoorway executorId={executorId} onOpen={() => setSource('t3')} /> : null}
    <QueryState query={list.query} loadingLabel={t('sessions.loading')} errorLabel={t('sessions.error')}>
      {() => <>{devGroups && list.sections.some(section => section.availability === 'reported') &&
        (['working', 'settled'] as const).map(group => {
          const rows = devGroups[group]
          if (group === 'settled' && !rows.length) return null
          const title = dev(`sections.${group}`)
          const identity = (task: (typeof rows)[number]) => ({
            executorId: task.computerId, sessionId: task.id, source: task.source,
          })
          return <Section key={group} title={title}>
            <DataTable columns={[{ key: 'title', header: t('sessions.title'), render: task =>
              <DevSessionLabel now={now} showIcon task={task} /> }]}
              empty={<p>{dev('home.nothing')}</p>} expandable={false} label={title} layout="fixed"
              onRowClick={task => void navigate(sessionCatalogPath(identity(task), home))}
              rowActionLabel={task => t('sessions.open', { title: task.title })}
              rowKey={task => nativeSessionCatalogKey(identity(task))} rows={rows} />
          </Section>
        })}
        {sections.map(section => <Section key={section.source} title={t(`catalog.sources.${section.source}`)}>
        {section.availability === 'unavailable' ? <p role="status" className="text-sm text-[color:var(--tx2)]">
          {t('catalog.t3Unavailable')}
        </p> : section.availability === 'directory' ? <Suspense fallback={<p>{t('sessions.loading')}</p>}>
          <T3CatalogDirectory section={section} home={home} />
        </Suspense> : <>
          <p className="text-sm text-[color:var(--tx3)]">{t('catalog.reported')}</p>
          <DataTable<NativeSessionCatalogRow>
            columns={[
              { key: 'title', header: t('sessions.title'), render: row => <span className="block min-w-0">
                <span className="block truncate font-medium" title={row.title}>{row.title}</span>
                <span className="block truncate text-sm text-[color:var(--tx3)]">{[
                  executorId ? null : row.executorLabel, t(`catalog.sources.${row.source}`),
                  row.shared ? t('sessions.shared') : t('sessions.yours'),
                ].filter(Boolean).join(' · ')}</span>
                <span className="block text-sm text-[color:var(--tx2)]">{sessionStatusSentence(row.status).label}</span>
                {row.pending ? <span className="block text-sm text-[color:var(--tx2)]">
                  {dev(row.pending.answerable ? `row.pending.${row.pending.kind}` : 'row.pendingElsewhere',
                    { program: t(`catalog.sources.${row.source}`) })}
                </span> : null}
                {rowDetail?.(row)}
              </span> },
              ...(rowActions ? [{ key: 'actions', header: t('catalog.actions'), render: rowActions }] : []),
            ]}
            empty={<p>{t('catalog.emptyReported')}</p>}
            expandable={false} label={t('catalog.list', { source: t(`catalog.sources.${section.source}`) })}
            layout="fixed" onRowClick={row => void navigate(sessionCatalogPath(row, home))}
            rowActionLabel={row => t('sessions.open', { title: row.title })}
            rowKey={nativeSessionCatalogKey} rows={section.rows} />
        </>}
      </Section>)}
        {list.hasMore ? <button className="admin-button admin-button-secondary justify-self-start"
          disabled={list.loadingMore} onClick={list.loadMore} type="button">{t('catalog.more')}</button> : null}
      </>}
    </QueryState>
  </div>
}
