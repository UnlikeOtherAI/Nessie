import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { nativeSessionCatalogKey, type ExecutorSessionCatalog, type NativeSessionSource } from '@nessie/schemas'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { isDesktopApp } from '../../../lib/desktop'
import { openExternalUrl } from '../../../lib/open-external-url'
import { recentT3Sessions } from '../../../lib/recent-t3-sessions'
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
export const SessionCatalogSidebar = ({ host, sections, tasks, now, query, more }: {
  host: SessionCatalogSidebarHost
  sections: ExecutorSessionCatalog['sections']
  tasks: readonly CatalogTask[]
  now: number
  query: { isPending: boolean; isError: boolean; refetch: () => unknown }
  more?: { busy: boolean; onPress: () => void }
}) => {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { pathname, search } = useLocation()
  const selectedSource = new URLSearchParams(search).get('source')
  const { working, settled } = groupDevTasks(tasks)
  const renderTask = (task: CatalogTask) => taskRow(task, now, pathname, selectedSource)
  const groups: SidebarMenuGroup[] = []
  const { query: local } = useLocalT3Sessions()
  const localWorking = local.isSuccess && local.data.some(list =>
    list.enabled && list.available && list.snapshot?.rows.some(row => row.running))
  if (local.isSuccess) {
    const items: SidebarMenuItem[] = recentT3Sessions(local.data).map(row => ({
      id: row.url, kind: 'row', label: row.title || t('localT3.untitled'), leading: { icon: 'code' },
      labelNode: <span className="min-w-0">
        <span className="block truncate">{row.title || t('localT3.untitled')}</span>
        <span className="block truncate text-xs opacity-75">
          {row.machine}{row.running ? ' · ' + t('catalog.t3.working') : ''}
        </span>
      </span>,
      onSelect: () => {
        if (isDesktopApp()) void openExternalUrl(row.url)
        else window.open(row.url, '_blank', 'noopener,noreferrer')
      },
    }))
    if (items.length) {
      items.push(...local.data.filter(list => list.enabled && list.snapshot?.rows.length).map(list => ({
        id: 't3-all-' + list.executorId, kind: 'row' as const, label: list.label,
        to: '/dev/computers/' + list.executorId + '?view=sessions&source=t3',
      })))
      groups.push({ id: 'local-t3-recent', header: { label: t('localT3.recent') }, items: { status: 'ready', items } })
    }
  }
  if (query.isPending || query.isError) groups.push({
    id: 'session-catalog-state', header: { label: t('sessions.list') },
    items: query.isError ? { status: 'error', message: t('sessions.error'), retryLabel: common('retry'),
      onRetry: () => { void query.refetch() } } : { status: 'loading', label: t('sessions.loading') },
  })
  else {
    const hasReportedSessions = host.hasComputers && sections.some(section => section.availability === 'reported')
    if (working.length || (!localWorking && (tasks.length || hasReportedSessions))) groups.push({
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
  }
  return <SidebarMenu expansion={host.expansion} model={{ ...host.model, groups: [...host.model.groups, ...groups] }} />
}
