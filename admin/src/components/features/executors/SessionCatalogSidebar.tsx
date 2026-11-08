import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { nativeSessionCatalogKey, type ExecutorSessionCatalog } from '@nessie/schemas'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { sessionStatusSentence } from '../../../lib/status-sentences'
import { SidebarMenu, type SidebarMenuExpansionController, type SidebarMenuModel,
  type SidebarMenuGroup } from '../../shared/sidebar-menu'

export type SessionCatalogSidebarHost = { model: SidebarMenuModel; expansion: SidebarMenuExpansionController }

/** The shared catalog's sidebar presentation keeps the menu's single scroller. */
export const SessionCatalogSidebar = ({ host, sections, query, more, renderT3 }: {
  host: SessionCatalogSidebarHost
  sections: ExecutorSessionCatalog['sections']
  query: { isPending: boolean; isError: boolean; refetch: () => unknown }
  more?: { busy: boolean; onPress: () => void }
  renderT3: (section: Extract<ExecutorSessionCatalog['sections'][number], { availability: 'directory' }>) => ReactNode
}) => {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { pathname, search } = useLocation()
  const selectedSource = new URLSearchParams(search).get('source')
  const groups: SidebarMenuGroup[] = sections.map(section => ({
    id: `session-source-${section.source}`, header: { label: t(`catalog.sources.${section.source}`), collapsible: false },
    items: { status: 'ready', items: section.availability === 'unavailable'
      ? [{ id: 't3-unavailable', kind: 'note', text: t('catalog.t3Unavailable'), tone: 'quiet' }]
      : section.availability === 'directory' ? [{ id: 't3-directory', kind: 'field', render: () => renderT3(section) }]
      : section.rows.length ? section.rows.map(row => ({
        id: nativeSessionCatalogKey(row), kind: 'row', label: row.title,
        testId: `dev-task-${row.source}-${row.executorId}-${row.sessionId}`,
        labelNode: <span className="flex min-w-0 flex-col py-1">
          <span className="truncate">{row.title}</span>
          <span className="truncate text-xs text-[color:var(--tx3)]">{row.executorLabel} · {row.pending
            ? dev(row.pending.answerable ? `row.pending.${row.pending.kind}` : 'row.pendingElsewhere',
              { program: t(`catalog.sources.${row.source}`) }) : sessionStatusSentence(row.status).label}</span>
        </span>,
        badge: row.pending?.answerable && !row.shared ? { count: row.pending.count } : undefined,
        leading: { icon: row.source === 'claude' ? 'sparkles' : row.source === 'terminal' ? 'tools' : 'code' },
        to: sessionCatalogPath(row), prewarm: sessionCatalogPath(row),
        selection: pathname === sessionCatalogPath(row).split('?')[0] && (!selectedSource || selectedSource === row.source)
          ? 'current' : undefined,
      })) : [{ id: `${section.source}-empty`, kind: 'note', text: t('catalog.emptyReported'), tone: 'quiet' }],
    },
  }))
  if (query.isPending || query.isError) groups.splice(0, groups.length, {
    id: 'session-catalog-state', header: { label: t('sessions.list') },
    items: query.isError ? { status: 'error', message: t('sessions.error'), retryLabel: common('retry'),
      onRetry: () => { void query.refetch() } } : { status: 'loading', label: t('sessions.loading') },
  })
  const last = groups.at(-1)
  if (more && last?.items && 'status' in last.items && last.items.status === 'ready') {
    last.items.more = { ...more, label: t('catalog.more') }
  }
  return <SidebarMenu expansion={host.expansion} model={{ ...host.model, groups: [...host.model.groups, ...groups] }} />
}
