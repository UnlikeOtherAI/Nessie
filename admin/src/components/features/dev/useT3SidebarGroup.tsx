import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { t3OrganizeTargetKey, usePendingT3OrganizeThreads } from '../../../facades/executors/t3-organize'
import { useLocalT3Sessions } from '../../../facades/executors/local-t3-sessions'
import type { MenuAccessory } from '../../../lib/interface/catalogue.generated'
import { formatLocalWake } from '../../../lib/local-datetime'
import { isReactNativeWebView } from '../../../lib/native-shell'
import {
  formatT3RelativeTime, formatT3WorkingDuration, partitionT3Sessions,
  t3EmptyReason, t3IncompleteHosts, type T3DisplaySession,
} from '../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups, t3NeedsYou, t3OpenGroups } from '../../../lib/t3-thread-groups'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useContextMenu } from '../../overlays/useContextMenu'
import type { SidebarMenuCount, SidebarMenuGroup, SidebarMenuItem } from '../../shared/sidebar-menu'
import { DEV_T3_GROUP, T3_GROUP_FOLD } from './buildDevMenuModel'
import { t3OrganizeItems, toSidebarActions, type T3OrganizeSubject } from './t3-organize-items'
import { localT3SessionPath, T3SessionRowContent, toUnifiedT3Row } from './T3SessionRow'
import { T3RowOrganizeMenu, useT3OrganizeSubmit } from './useT3ThreadOrganize'

/** The rest of the settled sessions are on Work; a menu is for finding the recent ones. */
const SETTLED_PREVIEW = 15

/**
 * Dev's one section of T3 Code sessions, in T3's own order: what is open, then
 * Working, Snoozed and Settled folded under it. The rows are the last ones each
 * computer sent, so the section is there before any computer answers.
 */
export const useT3SidebarGroup = ({ currentPath, hasComputers, now }: {
  currentPath: string
  hasComputers: boolean
  now: number
}): { group: SidebarMenuGroup | null; hasRows: boolean; overlay: ReactNode } => {
  const { t } = useTranslation('executors')
  const { t: dev, i18n } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const openRoute = useOpenRoute()
  const { query } = useLocalT3Sessions()
  const menu = useContextMenu()
  const focus = useRef<HTMLElement | null>(null)
  const [subject, setSubject] = useState<T3OrganizeSubject | null>(null)
  const pending = usePendingT3OrganizeThreads()
  const send = useT3OrganizeSubmit()
  const native = isReactNativeWebView()
  const untitled = t('localT3.untitled')
  const sessions = query.data ? partitionT3Sessions(query.data, now) : null
  const known = knownT3ThreadGroups(sessions?.all ?? [], i18n.language)
  // The menu lives outside the row. Retire it as soon as its row disappears
  // or becomes read-only, even when a later Retry restores the same thread.
  const target = subject?.target
  if (target && 'executorId' in target && !sessions?.all.some(row =>
    row.executorId === target.executorId && row.id === target.threadId && row.canOrganize)) {
    setSubject(null)
  }

  const count = (value: number): SidebarMenuCount =>
    ({ text: String(value), label: dev('t3Organize.count', { count: value }) })
  const needsYou = (rows: readonly T3DisplaySession[]): SidebarMenuCount | undefined => {
    const waiting = rows.filter(t3NeedsYou).length
    return waiting ? { text: String(waiting), label: dev('t3Organize.needsYou', { count: waiting }) } : undefined
  }
  /** What the row's own drawing says at its end, for a list drawn by the phone app. */
  const accessories = (row: T3DisplaySession, slim: boolean): MenuAccessory[] => {
    if (row.snoozedUntil && Date.parse(row.snoozedUntil) > now) {
      const until = dev('t3Organize.until', { when: formatLocalWake(row.snoozedUntil, i18n.language, now) })
      return [{ label: until, text: until }]
    }
    if (slim || row.status === 'ready') {
      const time = formatT3RelativeTime(row.activityAt, now)
      return time ? [{ label: time, text: time }] : []
    }
    const status = dev(`t3Session.status.${row.status}`)
    const label = [status, row.status === 'working' ? formatT3WorkingDuration(row.workingStartedAt, now) : '']
      .filter(Boolean).join(' ')
    return [t3NeedsYou(row) || row.status === 'failed' || row.status === 'limited'
      ? { icon: 'circleAlert', label, text: label, warning: true }
      : { label, text: label }]
  }

  const rowItem = (session: T3DisplaySession, { inGroup = false, slim = false } = {}): SidebarMenuItem => {
    const row = toUnifiedT3Row(session, { inGroup, slim, untitled })
    const { organize } = row
    const organizing = organize ? pending.has(t3OrganizeTargetKey(organize.target)) : false
    const to = localT3SessionPath(session.executorId, session.id)
    return {
      accessories: organizing ? [{ label: dev('t3Organize.saving'), progress: true }] : accessories(session, slim),
      id: session.url,
      kind: 'row',
      label: row.title,
      labelNode: <T3SessionRowContent row={{ ...row, organizing }} now={now} />,
      // The phone app draws the row itself, without the project mark above.
      leading: native ? { icon: 'code' } : undefined,
      plainHint: [row.machine, row.group?.name].filter(Boolean).join(' · '),
      prewarm: to,
      selection: currentPath === to ? 'current' : undefined,
      to,
      ...(organize && !organizing ? {
        gestures: menu.triggerPropsFor(element => { focus.current = element; setSubject(organize) }),
        menu: {
          label: dev('t3Organize.menu', { title: organize.title }),
          nativeItems: native ? toSidebarActions(t3OrganizeItems({ groups: known, language: i18n.language, now,
            scope: 'list', submit: input => void send(organize, input), subject: organize, t: dev })) : undefined,
          onOpen: button => {
            focus.current = button
            setSubject(organize)
            menu.openFor(button)
          },
        },
      } : null),
    }
  }
  const fold = (id: string, label: string, rows: readonly T3DisplaySession[],
    { inGroup = false, preview = rows.length, slim = false, startsOpen = false } = {}): SidebarMenuItem[] =>
    rows.length ? [{
      children: { items: rows.slice(0, preview).map(row => rowItem(row, { inGroup, slim })), status: 'ready' },
      count: count(rows.length), id, kind: 'fold', label, startsOpen, unreadWhenCollapsed: needsYou(rows),
      // Folding a project tidies the list. It never puts away a session that waits for the person.
      staysWhenCollapsed: id.startsWith(T3_GROUP_FOLD)
        ? rows.filter(t3NeedsYou).map(row => rowItem(row, { inGroup })) : [],
    }] : []

  const hasRows = Boolean(sessions?.all.some(row => row.section !== 'archived'))
  const items = (): SidebarMenuItem[] => {
    if (!sessions || !query.data) return []
    const incomplete = t3IncompleteHosts(query.data)
    const notices: SidebarMenuItem[] = []
    if (query.isError || !hasRows || incomplete.length) {
      const reason = t3EmptyReason(query.data)
      notices.push({
        id: 't3-empty', kind: 'note', tone: 'quiet',
        text: query.isError ? t('sessions.error') : reason === 'off' ? dev('nav.t3Off') : t(`localT3.${reason}`),
        action: query.isError ? { label: common('retry'), onPress: () => { void query.refetch() } }
          : reason === 'empty' ? undefined
          : { label: dev('machines.title'), onPress: () => void openRoute('/dev/machines') },
      })
    }
    if (!hasRows) return notices
    const open = t3OpenGroups(sessions, i18n.language)
    return [
      ...notices,
      ...(open.sections.length ? [
        ...open.sections.flatMap(section =>
          fold(T3_GROUP_FOLD + section.key, section.group.name, section.rows, { inGroup: true, startsOpen: true })),
        ...fold(T3_GROUP_FOLD + 'none', dev('t3Organize.noGroup'), open.loose, { startsOpen: true }),
      ] : [
        ...sessions.active.map(row => rowItem(row)),
        ...fold('t3-working', dev('sections.working'), sessions.working, { startsOpen: true }),
      ]),
      ...fold('t3-snoozed', t('catalog.t3.snoozed'), sessions.snoozed),
      ...fold('t3-settled', dev('sections.settled'), sessions.settled, { preview: SETTLED_PREVIEW, slim: true }),
    ]
  }
  const open = sessions ? [...sessions.active, ...sessions.working] : []
  const group: SidebarMenuGroup | null = hasComputers || query.data?.length ? {
    header: {
      count: open.length ? count(open.length) : undefined,
      label: dev('nav.t3Sessions'),
      startsCollapsed: true,
      unreadWhenCollapsed: needsYou(open),
    },
    id: DEV_T3_GROUP,
    items: query.isError ? { items: hasRows ? items() : [], message: t('sessions.error'),
      onRetry: () => { void query.refetch() }, retryLabel: common('retry'), status: 'error' }
      : query.data ? { items: items(), status: 'ready' }
        : { label: t('sessions.loading'), status: 'loading' },
    privateContent: true,
  } : null
  return {
    group,
    hasRows,
    overlay: subject ? <T3RowOrganizeMenu key={t3OrganizeTargetKey(subject.target)} subject={subject}
      groups={known} anchor={menu} returnFocusRef={focus} /> : null,
  }
}
