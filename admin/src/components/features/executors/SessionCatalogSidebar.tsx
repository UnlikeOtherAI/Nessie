import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  nativeSessionCatalogKey,
  type ExecutorSessionCatalog,
  type NativeSessionSource,
  type T3LocalProjectIconColor,
  type T3LocalThreadStatus,
} from '@nessie/schemas'
import { groupDevTasks, type DevTask } from '../../../lib/dev-work'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { T3SessionRowContent, type UnifiedSessionRow } from '../dev/T3SessionRow'
import { DEV_SETTLED_GROUP, DEV_WORKING_GROUP } from '../dev/buildDevMenuModel'
import { useT3SidebarGroup } from '../dev/useT3SidebarGroup'
import {
  SidebarMenu,
  type SidebarMenuExpansionController,
  type SidebarMenuModel,
  type SidebarMenuGroup,
  type SidebarMenuItem,
} from '../../shared/sidebar-menu'

export type SessionCatalogSidebarHost = {
  model: SidebarMenuModel
  expansion: SidebarMenuExpansionController
  hasComputers: boolean
}

type CatalogTask = DevTask & { source: NativeSessionSource }

const SOURCE_BADGE: Record<
  NativeSessionSource,
  { monogram: string; color: T3LocalProjectIconColor; provider: string }
> = {
  codex: { monogram: 'CX', color: 'emerald', provider: 'codex' },
  claude: { monogram: 'CL', color: 'orange', provider: 'claudeAgent' },
  terminal: { monogram: 'SH', color: 'gray', provider: 'terminal' },
}

const nativeTaskStatus = (task: CatalogTask): T3LocalThreadStatus => {
  if (task.stage === 'attention') return task.pending?.kind === 'approval' ? 'approval' : 'input'
  if (task.stage === 'running') return 'working'
  if (task.status === 'failed') return 'failed'
  return 'ready'
}

export const toUnifiedNativeRow = (
  task: CatalogTask,
  onSelect: () => void,
  sourceLabel?: string,
): UnifiedSessionRow => {
  const badge = SOURCE_BADGE[task.source]
  return {
    id: nativeSessionCatalogKey({ executorId: task.computerId, sessionId: task.id, source: task.source }),
    title: task.title,
    machine: task.computer,
    updatedAt: task.updatedAt,
    activityAt: task.updatedAt,
    status: nativeTaskStatus(task),
    workingStartedAt: task.workingSince,
    projectMonogram: badge.monogram,
    projectColor: badge.color,
    provider: badge.provider,
    sourceLabel,
    onSelect,
  }
}

const nativeSidebarRow = (
  task: CatalogTask,
  now: number,
  currentPath: string,
  selectedSource: string | null,
): SidebarMenuItem => {
  const identity = { executorId: task.computerId, sessionId: task.id, source: task.source }
  const to = sessionCatalogPath(identity)
  const pending = task.stage === 'attention' ? task.pending : null
  const unified = toUnifiedNativeRow(task, () => undefined)
  return {
    id: nativeSessionCatalogKey(identity),
    kind: 'row',
    label: task.title,
    badge: pending?.answerable && !task.shared ? { count: pending.count } : undefined,
    labelNode: <T3SessionRowContent row={unified} now={now} />,
    selection: currentPath === to.split('?')[0] && (!selectedSource || selectedSource === task.source)
      ? 'current' : undefined,
    prewarm: to,
    to,
    testId: `dev-task-${task.source}-${task.computerId}-${task.id}`,
  }
}

const NATIVE_SOURCES: readonly NativeSessionSource[] = ['codex', 'claude', 'terminal']

/**
 * The shared catalog's sidebar presentation keeps the menu's single scroller.
 * `otherSessions` adds what Codex, Claude and terminals reported under T3's section.
 */
export const SessionCatalogSidebar = ({ host, otherSessions, sections, tasks, now, query, more }: {
  host: SessionCatalogSidebarHost
  otherSessions: boolean
  sections: ExecutorSessionCatalog['sections']
  tasks: readonly CatalogTask[]
  now: number
  query: { isPending: boolean; isError: boolean; onRetry: () => void }
  more?: { busy: boolean; onPress: () => void }
}) => {
  const { t } = useTranslation('executors')
  const { t: dev } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { pathname, search } = useLocation()
  const selectedSource = new URLSearchParams(search).get('source')
  const { group: t3, hasRows: hasT3, overlay } = useT3SidebarGroup({
    currentPath: pathname, hasComputers: host.hasComputers, now,
  })

  const nativeBySource = NATIVE_SOURCES
    .map(source => ({
      source,
      rows: tasks
        .filter(task => task.source === source)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    }))
    .filter(entry => entry.rows.length > 0)

  // What Codex, Claude and terminals reported:
  // - beside T3 or each other, a section per source, newest first;
  // - a single source alone keeps Working / Settled.
  const reportedGroups = (): SidebarMenuGroup[] => {
    const error: SidebarMenuGroup = {
      id: 'session-catalog-state',
      header: { label: t('sessions.list') },
      items: { status: 'error', message: t('sessions.error'), retryLabel: common('retry'), onRetry: query.onRetry },
    }
    if (!tasks.length) {
      if (query.isError) return [error]
      if (query.isPending) return hasT3 ? [] : [{
        id: 'session-catalog-state', header: { label: t('sessions.list') },
        items: { status: 'loading', label: t('sessions.loading') },
      }]
    }
    const renderTask = (task: CatalogTask) => nativeSidebarRow(task, now, pathname, selectedSource)
    const pages: SidebarMenuGroup[] = query.isError ? [error] : more ? [{
      id: 'dev-session-pages',
      items: { status: 'ready', items: [], more: { ...more, label: t('catalog.more') } },
    }] : []
    if ((hasT3 ? 1 : 0) + nativeBySource.length > 1) {
      return [...nativeBySource.map((entry): SidebarMenuGroup => ({
        id: `dev-source-${entry.source}`,
        header: { label: `${t(`catalog.sources.${entry.source}`)} · ${entry.rows.length}`, startsCollapsed: hasT3 },
        items: { status: 'ready', items: entry.rows.map(renderTask) },
      })), ...pages]
    }
    if (hasT3) return []
    const { working, settled } = groupDevTasks(tasks)
    const hasReportedSessions = host.hasComputers && sections.some(section => section.availability === 'reported')
    return [
      ...(working.length || tasks.length || hasReportedSessions ? [{
        id: DEV_WORKING_GROUP,
        header: { label: dev('sections.working') },
        items: {
          status: 'ready' as const,
          items: working.length
            ? working.map(renderTask)
            : [{ id: 'dev-no-working-sessions', kind: 'note' as const, text: dev('home.nothing'), tone: 'quiet' as const }],
        },
      }] : []),
      ...(settled.length ? [{
        id: DEV_SETTLED_GROUP,
        header: { label: dev('sections.settled'), startsCollapsed: true },
        items: { status: 'ready' as const, items: settled.map(renderTask) },
      }] : []),
      ...pages,
    ]
  }
  const groups = [...host.model.groups, ...(t3 ? [t3] : []), ...(otherSessions ? reportedGroups() : [])]

  return <>
    <SidebarMenu expansion={host.expansion} model={{ ...host.model, groups }} />
    {overlay}
  </>
}
