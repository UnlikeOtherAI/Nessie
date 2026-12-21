import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailAccountRecord, ConnectedMailSource } from '@nessie/schemas'

import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { useChannelsInboxUnread, useMarkChannelsInboxRead } from '../../../facades/channels/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { mailPath, useConnectedMailAccounts, useConnectedMailSummary } from '../../../facades/mail/hooks'
import { connectedMailSettingsPath } from '../../../facades/mail/settings-path'
import { useThreadActivity } from '../../../facades/threads/activity-hooks'
import { getCookie, getStoredJson, setCookie, setStoredJson } from '../../../lib/storage'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { notifyMutationError } from '../../../providers/ToastProvider'
import { useSectionFeatures } from '../../../providers/useSectionFeatures'
import type { RevealedChannel, SidebarProject } from '../types'
import {
  COLLAPSED_PROJECT_IDS_COOKIE,
  expandCollapsedProject,
  parseCollapsedProjectIds,
  retainCollapsedProjectIds,
  serializeCollapsedProjectIds,
} from './collapsed-projects'
import type { LiveInboxMenuContext } from './input'

/**
 * Which agents' conversation lists the reader left open, by agent id. A
 * per-device convenience like the section collapse cookies, so a reload draws
 * the menu the reader left rather than folding it shut and reopening it.
 */
const AGENTS_EXPANDED_KEY = 'nessie.sidebar.agent-conversations-expanded'
const INBOX_COLLAPSED_COOKIE = 'nessie.sidebar.inbox-collapsed'
const MAIL_ROUTE_RE = /^\/channels\/inbox\/mail\/([^/]+)\/([^/]+)/

const LIVE_INBOX_CONTEXT_BY_PROJECT_SET = new WeakMap<ReadonlySet<string>, LiveInboxMenuContext>()

export const readLiveInboxMenuContext = (
  collapsedProjectIds: ReadonlySet<string>,
): LiveInboxMenuContext | undefined => LIVE_INBOX_CONTEXT_BY_PROJECT_SET.get(collapsedProjectIds)

const readAgentsExpanded = (): Record<string, boolean> => {
  const stored = getStoredJson(AGENTS_EXPANDED_KEY)
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {}
  return Object.fromEntries(Object.entries(stored).filter(([, open]) => typeof open === 'boolean'))
}

export const CHANNELS_GROUPS = ['starred', 'projects', 'channels', 'dms'] as const
export type ChannelsGroupId = (typeof CHANNELS_GROUPS)[number]

export const projectExpansionId = (projectId: string): string => `project:${projectId}`
export const agentExpansionId = (agentId: string): string => `agent:${agentId}`
export const mailAccountExpansionId = (source: ConnectedMailSource, accountId: string): string =>
  `mail-account:${source}:${accountId}`

type ChannelsMenuExpansionInput = {
  /** Each section's fold, which the shell remembers in a cookie of its own. */
  groups: Record<ChannelsGroupId, { collapsed: boolean; toggle: () => void }>
  pathname: string
  revealedChannel: RevealedChannel | null
  /** The agent whose DM is the room on screen, if it is one. */
  selectedAgentId: string | undefined
  sidebarProjects: SidebarProject[]
  sidebarProjectsLoaded: boolean
}

const isMailSource = (value: string): value is ConnectedMailSource =>
  value === 'gmail' || value === 'microsoft' || value === 'mailbox'

/**
 * What is open in the Channels menu, answered from where each thing has
 * always been remembered: the sections in the shell's cookies, the projects
 * in `collapsedProjectIds`, each agent's conversations on this device, and an
 * agent's Tickets and Documents for as long as the menu is on screen.
 */
export const useChannelsMenuExpansion = ({
  groups,
  pathname,
  revealedChannel,
  selectedAgentId,
  sidebarProjects,
  sidebarProjectsLoaded,
}: ChannelsMenuExpansionInput) => {
  const { search } = useLocation()
  const { t: tMail } = useTranslation('mailConnections')
  const { t: tInbox } = useTranslation('inbox')
  const openRoute = useOpenRoute()
  const personalSettingsPath = usePersonalSettingsPath()
  const inboxUnreadQuery = useChannelsInboxUnread()
  // The inbox summary already includes the same disclosure-filtered count.
  // Keep the independent Threads read available if that summary fails.
  const activity = useThreadActivity({ enabled: inboxUnreadQuery.isError && !inboxUnreadQuery.data })
  const markInboxRead = useMarkChannelsInboxRead()
  const mailAllowed = useSectionFeatures().enabled('comms')
  const mailAccountsQuery = useConnectedMailAccounts(mailAllowed)
  const mailSummaryQuery = useConnectedMailSummary(mailAllowed)

  const [collapsedProjectIds, setCollapsedProjectIds] = useState(() =>
    parseCollapsedProjectIds(getCookie(COLLAPSED_PROJECT_IDS_COOKIE)))
  const [inboxCollapsed, setInboxCollapsed] = useState(() => getCookie(INBOX_COLLAPSED_COOKIE) === '1')
  const [agentsExpanded, setAgentsExpanded] = useState(readAgentsExpanded)
  const [folds, setFolds] = useState<Record<string, boolean>>({})

  const mailMatch = MAIL_ROUTE_RE.exec(pathname)
  const activeMailSource = mailMatch && isMailSource(mailMatch[1]!) ? mailMatch[1] : undefined
  const activeMailAccountId = mailMatch?.[2] ? decodeURIComponent(mailMatch[2]) : undefined
  const activeMailFolder = useMemo(
    () => (mailMatch ? new URLSearchParams(search).get('folder') ?? undefined : undefined),
    [mailMatch, search],
  )

  const persistCollapsedProjectIds = useCallback((projectIds: ReadonlySet<string>) => {
    setCookie(COLLAPSED_PROJECT_IDS_COOKIE, serializeCollapsedProjectIds(projectIds))
  }, [])

  // Drop what is remembered of projects that no longer exist, once the list
  // has loaded: before that, every project looks deleted.
  useEffect(() => {
    if (!sidebarProjectsLoaded) return

    setCollapsedProjectIds((current) => {
      const next = retainCollapsedProjectIds(current, sidebarProjects)
      if (next.size === current.size) return current
      persistCollapsedProjectIds(next)
      return next
    })
  }, [persistCollapsedProjectIds, sidebarProjects, sidebarProjectsLoaded])

  // A channel nobody can see is not a channel that was created: a channel added
  // to a project whose list is closed opens that list. Keyed by the new
  // channel's id, so collapsing the project and adding another one opens it
  // again — and so this never fights a collapse the person performs afterwards.
  useEffect(() => {
    const projectId = revealedChannel?.projectId
    if (!projectId) return

    setCollapsedProjectIds((current) => {
      const next = expandCollapsedProject(current, projectId)
      if (next === current) return current
      persistCollapsedProjectIds(next)
      return next as Set<string>
    })
  }, [persistCollapsedProjectIds, revealedChannel])

  // Arriving in an agent's DM opens its conversations; closing them afterwards
  // sticks until the reader arrives again.
  useEffect(() => {
    if (!selectedAgentId) return
    setAgentsExpanded((current) =>
      (current[selectedAgentId] === true ? current : { ...current, [selectedAgentId]: true }))
  }, [pathname, selectedAgentId])

  useEffect(() => {
    if (!activeMailSource || !activeMailAccountId) return
    const key = mailAccountExpansionId(activeMailSource, activeMailAccountId)
    setFolds((current) => (current[key] === true ? current : { ...current, [key]: true }))
  }, [activeMailAccountId, activeMailSource])

  const controller = useMemo<SidebarMenuExpansionController>(() => {
    const group = (id: string) =>
      CHANNELS_GROUPS.find((candidate) => groupExpansionId(candidate) === id)
    const inboxId = groupExpansionId('inbox')
    return {
      isExpanded: (id, fallback) => {
        if (id === inboxId) return !inboxCollapsed
        const section = group(id)
        if (section) return !groups[section].collapsed
        if (id.startsWith('project:')) return !collapsedProjectIds.has(id.slice('project:'.length))
        if (id.startsWith('agent:')) return agentsExpanded[id.slice('agent:'.length)] ?? fallback
        return folds[id] ?? fallback
      },
      toggle: (id, expanded) => {
        if (id === inboxId) {
          setInboxCollapsed((current) => {
            const next = !current
            setCookie(INBOX_COLLAPSED_COOKIE, next ? '1' : '0')
            return next
          })
          return
        }
        const section = group(id)
        if (section) {
          groups[section].toggle()
          return
        }
        if (id.startsWith('project:')) {
          const projectId = id.slice('project:'.length)
          setCollapsedProjectIds((current) => {
            const next = new Set(current)
            if (next.has(projectId)) next.delete(projectId)
            else next.add(projectId)
            persistCollapsedProjectIds(next)
            return next
          })
          return
        }
        if (id.startsWith('agent:')) {
          const agentId = id.slice('agent:'.length)
          setStoredJson(AGENTS_EXPANDED_KEY, { ...readAgentsExpanded(), [agentId]: !expanded })
          setAgentsExpanded((current) => ({ ...current, [agentId]: !expanded }))
          return
        }
        setFolds((current) => ({ ...current, [id]: !expanded }))
      },
    }
  }, [agentsExpanded, collapsedProjectIds, folds, groups, inboxCollapsed, persistCollapsedProjectIds])

  const onOpenPath = useCallback((path: string) => {
    void openRoute(path)
  }, [openRoute])

  const onComposeMail = useCallback((account: ConnectedMailAccountRecord) => {
    void openRoute(`${mailPath({ accountId: account.id, source: account.source })}/compose`)
  }, [openRoute])

  const onReconnectMail = useCallback((account: ConnectedMailAccountRecord) => {
    void openRoute(connectedMailSettingsPath(account))
  }, [openRoute])

  const onOpenMailConnections = useCallback(() => {
    void openRoute(personalSettingsPath('/settings/accounts'))
  }, [openRoute, personalSettingsPath])

  const markInboxScopeRead = useCallback((scope: Parameters<typeof markInboxRead.mutate>[0]) => {
    markInboxRead.mutate(scope, {
      onError: (cause) => notifyMutationError(formErrorMessage(cause, tInbox('markAllReadFailed'))),
    })
  }, [markInboxRead, tInbox])

  const collapsedWithInbox = useMemo(() => {
    const next = new Set(collapsedProjectIds)
    const projectMatch = /^\/channels\/inbox\/projects\/([^/]+)/.exec(pathname)
    const inboxProjectId = projectMatch?.[1] ? decodeURIComponent(projectMatch[1]) : undefined
    const inboxSection = new URLSearchParams(search).get('section') ?? undefined
    const isUnreadRoute = pathname === '/channels/inbox/unread' || pathname === '/unread-messages'
    LIVE_INBOX_CONTEXT_BY_PROJECT_SET.set(next, {
      activeRoute: {
        accountId: activeMailAccountId,
        allInboxes: pathname === '/channels/inbox/all',
        direct: pathname === '/channels/inbox/direct' || (isUnreadRoute && inboxSection === 'direct'),
        folder: activeMailFolder,
        inboxOverview: pathname === '/channels/inbox',
        projectId: inboxProjectId,
        section: inboxSection,
        shared: pathname === '/channels/inbox/shared' || (isUnreadRoute && inboxSection === 'shared'),
        source: activeMailSource,
        threads: pathname === '/channels/inbox/threads' || pathname === '/threads',
        unread: isUnreadRoute,
      },
      mailAccounts: mailAccountsQuery.data ?? [],
      mailAccountsError: mailAccountsQuery.isError,
      mailAccountsPending: mailAccountsQuery.isPending,
      mailSummary: mailSummaryQuery.data,
      markInboxPending: markInboxRead.isPending,
      markInboxScopeRead,
      onComposeMail,
      onOpenMailConnections,
      onOpenPath,
      onReconnectMail,
      tMail,
      unread: inboxUnreadQuery.data,
    })
    return next
  }, [
    activeMailAccountId,
    activeMailFolder,
    activeMailSource,
    collapsedProjectIds,
    inboxUnreadQuery.data,
    mailAccountsQuery.data,
    mailAccountsQuery.isError,
    mailAccountsQuery.isPending,
    mailSummaryQuery.data,
    markInboxRead.isPending,
    markInboxScopeRead,
    onComposeMail,
    onOpenMailConnections,
    onOpenPath,
    onReconnectMail,
    pathname,
    search,
    tMail,
  ])

  return {
    collapsedProjectIds: collapsedWithInbox,
    controller,
    threadsUnreadCount: inboxUnreadQuery.data?.threadsUnreadTotal ?? activity.data?.unreadTotal ?? 0,
  }
}
