import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import {
  nativeSessionCatalogKey,
  type ExecutorSessionCatalog,
  type NativeSessionSource,
  type T3LocalProjectIconColor,
  type T3LocalThreadStatus,
} from '@nessie/schemas'
import { t3OrganizeTargetKey, usePendingT3OrganizeThreads } from '../../../facades/executors/t3-organize'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import { partitionT3Sessions, type T3DisplaySession } from '../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups, t3NeedsYou, t3OpenGroups } from '../../../lib/t3-thread-groups'
import { useContextMenu } from '../../overlays/useContextMenu'
import { T3RowOrganizeMenu, type T3OrganizeSubject } from '../dev/useT3ThreadOrganize'
import { groupDevTasks, type DevTask } from '../../../lib/dev-work'
import { sessionCatalogPath } from '../../../lib/session-catalog'
import { localT3SessionPath, T3SessionRowContent, toUnifiedT3Row, type UnifiedSessionRow } from '../dev/T3SessionRow'
import { DEV_SETTLED_GROUP, DEV_WORKING_GROUP } from '../dev/buildDevMenuModel'
import {
  SidebarMenu, groupExpansionId,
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

const t3SidebarRow = (
  session: T3DisplaySession,
  now: number,
  untitled: string,
  currentPath: string,
  slim = false,
  inGroup = false,
  organizing = false,
): SidebarMenuItem => {
  const unified = toUnifiedT3Row(session, { slim, untitled, inGroup })
  const to = localT3SessionPath(session.executorId, session.id)
  return {
    id: session.url,
    kind: 'row',
    label: unified.title,
    labelNode: <T3SessionRowContent row={{ ...unified, organizing }} now={now} />,
    selection: currentPath === to.split('?')[0] ? 'current' : undefined,
    prewarm: to,
    to,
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
const SIDEBAR_SETTLED_PREVIEW = 15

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
  const { t: dev, i18n } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const { pathname, search } = useLocation()
  const selectedSource = new URLSearchParams(search).get('source')
  const untitled = t('localT3.untitled')

  const { query: local } = useLocalT3Sessions()
  const t3 = local.data ? partitionT3Sessions(local.data, now) : null
  const hasT3 = Boolean(t3 && t3.all.some(row => row.section !== 'archived'))
  const menu = useContextMenu()
  const focus = useRef<HTMLElement | null>(null)
  const [subject, setSubject] = useState<T3OrganizeSubject | null>(null)
  const pending = usePendingT3OrganizeThreads()
  const known = knownT3ThreadGroups(t3?.all ?? [], i18n.language)
  const count = (value: number) => ({ text: String(value), label: dev('t3Organize.count', { count: value }) })
  const a11yAttention = (value: number) => value ? {
    text: String(value), label: dev('t3Organize.needsYou', { count: value }),
  } : undefined
  const rowItem = (row: T3DisplaySession, slim = false, grouped = false): SidebarMenuItem => {
    const organize = toUnifiedT3Row(row, { untitled }).organize
    const organizing = organize ? pending.has(t3OrganizeTargetKey(organize.target)) : false
    const item = t3SidebarRow(row, now, untitled, pathname, slim, grouped, organizing)
    return item.kind === 'row' && organize && !organizing ? { ...item,
      gestures: menu.triggerPropsFor(element => { focus.current = element; setSubject(organize) }),
      menu: { label: dev('t3Organize.menu', { title: organize.title }), onOpen: button => {
        focus.current = button
        setSubject(organize)
        menu.openFor(button)
      } },
    } : item
  }

  const nativeBySource = NATIVE_SOURCES
    .map(source => ({
      source,
      rows: tasks
        .filter(task => task.source === source)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    }))
    .filter(entry => entry.rows.length > 0)

  const sourceCount = (hasT3 ? 1 : 0) + nativeBySource.length
  const groups: SidebarMenuGroup[] = []

  // T3 Code sessions in exact T3 mobile order: Active (top), Working (N), Snoozed (N), Settled (N).
  if (hasT3 && t3) {
    const open = t3OpenGroups(t3, i18n.language)
    if (open.sections.length) {
      for (const section of open.sections) groups.push({
        id: 't3-group-' + section.key, privateContent: true,
        header: { label: section.group.name, icon: 'layers', unreadWhenCollapsed: a11yAttention(section.attention),
          count: host.expansion.isExpanded(groupExpansionId('t3-group-' + section.key), true)
            ? undefined : count(section.rows.length) },
        items: { status: 'ready', items: section.rows.map(row => rowItem(row, false, true)) },
      })
      if (open.loose.length) groups.push({
        id: 't3-group-none', privateContent: true,
        header: { label: dev('t3Organize.noGroup'), icon: 'layers',
          count: host.expansion.isExpanded(groupExpansionId('t3-group-none'), true) ? undefined : count(open.loose.length),
          unreadWhenCollapsed: a11yAttention(open.loose.filter(t3NeedsYou).length) },
        items: { status: 'ready', items: open.loose.map(row => rowItem(row)) },
      })
    } else {
      if (t3.active.length) groups.push({
        id: 't3-active', privateContent: true,
        header: sourceCount > 1 ? { label: t('catalog.sources.t3') } : undefined,
        items: { status: 'ready', items: t3.active.map(row => rowItem(row)) },
      })
      if (t3.working.length) groups.push({
        id: 't3-working', privateContent: true,
        header: { label: dev('sections.working'), count: count(t3.working.length) },
        items: { status: 'ready', items: t3.working.map(row => rowItem(row)) },
      })
    }
    if (t3.snoozed.length) {
      groups.push({
        id: 't3-snoozed', privateContent: true,
        header: { label: t('catalog.t3.snoozed'), startsCollapsed: true, count: count(t3.snoozed.length) },
        items: { status: 'ready', items: t3.snoozed.map(row => rowItem(row)) },
      })
    }
    if (t3.settled.length) {
      groups.push({
        id: 't3-settled', privateContent: true,
        header: { label: dev('sections.settled'), startsCollapsed: true, count: count(t3.settled.length) },
        items: {
          status: 'ready',
          items: t3.settled
            .slice(0, SIDEBAR_SETTLED_PREVIEW)
            .map(row => rowItem(row, true)),
        },
      })
    }
  }

  // Native reported sources (Codex, Claude, Terminal):
  // - Multiple sources -> separate section per source underneath Work, chronologically newest on top.
  // - Single native-only source -> preserve Working / Settled grouping.
  if ((query.isPending || query.isError) && !tasks.length) {
    if (!hasT3) {
      groups.push({
        id: 'session-catalog-state',
        header: { label: t('sessions.list') },
        items: query.isError
          ? { status: 'error', message: t('sessions.error'), retryLabel: common('retry'), onRetry: () => { void query.refetch() } }
          : { status: 'loading', label: t('sessions.loading') },
      })
    }
  } else if (sourceCount > 1) {
    for (const entry of nativeBySource) {
      groups.push({
        id: `dev-source-${entry.source}`,
        header: { label: `${t(`catalog.sources.${entry.source}`)} · ${entry.rows.length}`, startsCollapsed: hasT3 },
        items: {
          status: 'ready',
          items: entry.rows.map(task => nativeSidebarRow(task, now, pathname, selectedSource)),
        },
      })
    }
    if (more) {
      groups.push({
        id: 'dev-session-pages',
        items: { status: 'ready', items: [], more: { ...more, label: t('catalog.more') } },
      })
    }
  } else if (!hasT3) {
    const { working, settled } = groupDevTasks(tasks)
    const renderTask = (task: CatalogTask) => nativeSidebarRow(task, now, pathname, selectedSource)
    const hasReportedSessions = host.hasComputers && sections.some(section => section.availability === 'reported')
    if (working.length || tasks.length || hasReportedSessions) {
      groups.push({
        id: DEV_WORKING_GROUP,
        header: { label: dev('sections.working') },
        items: {
          status: 'ready',
          items: working.length
            ? working.map(renderTask)
            : [{ id: 'dev-no-working-sessions', kind: 'note', text: dev('home.nothing'), tone: 'quiet' }],
        },
      })
    }
    if (settled.length) {
      groups.push({
        id: DEV_SETTLED_GROUP,
        header: { label: dev('sections.settled'), startsCollapsed: true },
        items: { status: 'ready', items: settled.map(renderTask) },
      })
    }
    if (more) {
      groups.push({
        id: 'dev-session-pages',
        items: { status: 'ready', items: [], more: { ...more, label: t('catalog.more') } },
      })
    }
  }

  return <>
    <SidebarMenu expansion={host.expansion} model={{ ...host.model, groups: [...host.model.groups, ...groups] }} />
    {subject ? <T3RowOrganizeMenu key={t3OrganizeTargetKey(subject.target)} subject={subject}
      groups={known} anchor={menu} returnFocusRef={focus} /> : null}
  </>
}
