import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { nativeSessionCatalogKey, type ExecutorSessionCatalog, type NativeSessionSource } from '@nessie/schemas'
import { groupDevTasks, type DevTask } from '../../../lib/dev-work'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { DEV_SESSION_ICONS, DevSessionLabel } from '../dev/DevSessionLabel'
import { DEV_SETTLED_GROUP, DEV_WORKING_GROUP } from '../dev/buildDevMenuModel'
import { SidebarMenu, type SidebarMenuExpansionController, type SidebarMenuModel,
  type SidebarMenuGroup, type SidebarMenuItem } from '../../shared/sidebar-menu'

export type SessionCatalogSidebarHost = {
  model: SidebarMenuModel
  expansion: SidebarMenuExpansionController
  hasComputers: boolean
}

type CatalogTask = DevTask & { source: NativeSessionSource }

const taskRow = (
  task: CatalogTask, now: number, currentPath: string, selectedSource: string | null,
): SidebarMenuItem => {
  const identity = { executorId: task.computerId, sessionId: task.id, source: task.source }
  const to = sessionCatalogPath(identity)
  const pending = task.stage === 'attention' ? task.pending : null
  return {
    id: nativeSessionCatalogKey(identity), kind: 'row', label: task.title,
    badge: pending?.answerable && !task.shared ? { count: pending.count } : undefined,
    leading: { icon: DEV_SESSION_ICONS[task.agent] },
    labelNode: <DevSessionLabel now={now} task={task} />,
    selection: currentPath === to.split('?')[0] && (!selectedSource || selectedSource === task.source)
      ? 'current' : undefined,
    prewarm: to, to,
    testId: `dev-task-${task.source}-${task.computerId}-${task.id}`,
  }
}

/** The shared catalog's sidebar presentation keeps the menu's single scroller. */
export const SessionCatalogSidebar = ({ host, sections, tasks, now, query, more, renderT3 }: {
  host: SessionCatalogSidebarHost
  sections: ExecutorSessionCatalog['sections']
  tasks: readonly CatalogTask[]
  now: number
  query: { isPending: boolean; isError: boolean; refetch: () => unknown }
  more?: { busy: boolean; onPress: () => void }
  renderT3: (section: Extract<ExecutorSessionCatalog['sections'][number], { availability: 'directory' }>) => ReactNode
}) => {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { pathname, search } = useLocation()
  const selectedSource = new URLSearchParams(search).get('source')
  const { working, settled } = groupDevTasks(tasks)
  const renderTask = (task: CatalogTask) => taskRow(task, now, pathname, selectedSource)
  const groups: SidebarMenuGroup[] = []
  if (query.isPending || query.isError) groups.push({
    id: 'session-catalog-state', header: { label: t('sessions.list') },
    items: query.isError ? { status: 'error', message: t('sessions.error'), retryLabel: common('retry'),
      onRetry: () => { void query.refetch() } } : { status: 'loading', label: t('sessions.loading') },
  })
  else {
    if (tasks.length || (host.hasComputers && sections.some(section => section.availability === 'reported'))) groups.push({
      id: DEV_WORKING_GROUP, header: { label: dev('sections.working') },
      items: { status: 'ready', items: working.length ? working.map(renderTask) : [
        { id: 'dev-no-working-sessions', kind: 'note', text: dev('home.nothing'), tone: 'quiet' },
      ] },
    })
    if (settled.length) groups.push({
      id: DEV_SETTLED_GROUP, header: { label: dev('sections.settled'), startsCollapsed: true },
      items: { status: 'ready', items: settled.map(renderTask) },
    })
    if (more) groups.push({ id: 'dev-session-pages', items: {
      status: 'ready', items: [], more: { ...more, label: t('catalog.more') },
    } })
    const t3 = sections.find(section => section.source === 't3')
    if (t3) groups.push({
      id: 'session-source-t3', header: { label: t('catalog.sources.t3'), collapsible: false },
      items: { status: 'ready', items: t3.availability === 'directory'
        ? [{ id: 't3-directory', kind: 'field', render: () => renderT3(t3) }]
        : [{ id: 't3-unavailable', kind: 'note', text: t('catalog.t3Unavailable'), tone: 'quiet' }],
      },
    })
  }
  return <SidebarMenu expansion={host.expansion} model={{ ...host.model, groups: [...host.model.groups, ...groups] }} />
}
