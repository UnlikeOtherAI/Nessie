import { Icon } from '../../../components/primitives/icons'
import { MailProviderMark } from '../../../components/shared/MailProviderMark'
import { ProjectAvatar } from '../../../components/shared/ProjectAvatar'
import { mailAllInboxesPath, mailPath } from '../../../facades/mail/hooks'
import { SectionList } from '../../../lib/interface/catalogue.generated'
import {
  sidebarBranch,
  type SidebarMenuCount,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import type { SidebarPerson } from '../types'
import type { ChannelsMenuInput } from './input'
import { channelsMenuRows } from './rows'
import { SidebarMailFoldersBranch } from './SidebarMailFoldersBranch'
import { mailAccountExpansionId, readLiveInboxMenuContext } from './useChannelsMenuExpansion'

export type { ChannelsMenuInput } from './input'

/**
 * The agent whose DM is the room on screen, wherever the menu lists it: as the
 * Personal Assistant, a product's assistant, an agent's DM or a starred agent.
 */
export const agentOfRoom = ({
  currentChannelId,
  personalAssistantAgent,
  personalAssistantChannelId,
  sidebarAgentDms,
  sidebarProductAssistants,
  visibleStarredEntries,
}: Pick<
  ChannelsMenuInput,
  | 'currentChannelId'
  | 'personalAssistantAgent'
  | 'personalAssistantChannelId'
  | 'sidebarAgentDms'
  | 'sidebarProductAssistants'
  | 'visibleStarredEntries'
>): string | undefined => {
  if (!currentChannelId) return undefined
  if (currentChannelId === personalAssistantChannelId) return personalAssistantAgent?.id
  const listed = sidebarProductAssistants.find((assistant) => assistant.dmChannelId === currentChannelId)
    ?? sidebarAgentDms.find((agent) => agent.dmChannelId === currentChannelId)
  if (listed) return listed.agentId ?? undefined
  const starred = visibleStarredEntries.find((entry) =>
    entry.type === 'agent' && entry.agent.homeChannelId === currentChannelId)
  return starred?.type === 'agent' ? starred.agent.id : undefined
}

/**
 * What the Channels menu holds, from what the shell knows: Threads and Unread
 * messages, then Starred, Projects, Shared channels and Direct messages.
 *
 * Whatever is starred is drawn in Starred and nowhere else, so nothing is
 * listed twice. In Direct messages the Personal Assistant comes first and the
 * reader's own DM directly under it, before everybody else's.
 *
 * It is a function of its input and nothing else, so what the menu holds for
 * a given shell can be tested without drawing it.
 */
export const buildChannelsMenuModel = (input: ChannelsMenuInput): SidebarMenuModel => {
  const { t } = input
  const {
    agentDmRow,
    groupDmRow,
    personRow,
    personalAssistantRow,
    productAssistantRow,
    projectRow,
    projectUnread,
    starredEntry,
    starredRooms,
    unreadIn,
    roomRows,
  } = channelsMenuRows(input)
  const sharedRooms = roomRows(input.standaloneChannels, null)

  const unreadBadge = (count: number): SidebarMenuCount | undefined => count > 0
    ? { label: t.shell('sidebar.unreadCount', { count }), text: String(count) }
    : undefined

  const isStarredPerson = (person: SidebarPerson): boolean =>
    input.starredUserIds.has(person.id)
    || Boolean(person.dmChannelId && input.starredChannelIds.has(person.dmChannelId))
  const viewer = input.sidebarPeople.find((person) => person.isViewer)
  const people = (candidates: readonly SidebarPerson[]): SidebarMenuRow[] =>
    candidates.filter((person) => !isStarredPerson(person)).map((person) => personRow(person, false))

  const assistantStarred = Boolean(
    (input.personalAssistantAgent && input.starredAgentIds.has(input.personalAssistantAgent.id))
    || (input.personalAssistantChannelId && input.starredChannelIds.has(input.personalAssistantChannelId)),
  )

  const productAssistants = input.sidebarProductAssistants
    .filter((assistant) => !input.starredChannelIds.has(assistant.dmChannelId))
  const agentDms = input.sidebarAgentDms.filter((agent) =>
    !input.starredAgentIds.has(agent.id) && !input.starredChannelIds.has(agent.dmChannelId))
  const groupDms = input.sidebarGroupDms.filter((group) => !input.starredChannelIds.has(group.dmChannelId))

  const directMessages: SidebarMenuRow[] = [
    ...(assistantStarred ? [] : [personalAssistantRow()]),
    ...people(viewer ? [viewer] : []),
    ...productAssistants.map(productAssistantRow),
    ...agentDms.map(agentDmRow),
    ...groupDms.map(groupDmRow),
    ...people(input.sidebarPeople.filter((person) => !person.isViewer)),
  ]
  const starred = starredRooms()
  const starredUnread = [...starred.values()].reduce((sum, count) => sum + count, 0)
  const dmChannelIds = [
    ...(assistantStarred ? [] : [input.personalAssistantChannelId]),
    ...productAssistants.map((item) => item.dmChannelId),
    ...agentDms.map((item) => item.dmChannelId),
    ...groupDms.map((item) => item.dmChannelId),
    ...input.sidebarPeople.filter((person) => !isStarredPerson(person)).map((person) => person.dmChannelId),
  ].filter((id): id is string => Boolean(id))
  const directUnread = directMessages.reduce((sum, row) => sum + (row.unread ?? 0), 0)

  const liveInbox = input.inbox ?? readLiveInboxMenuContext(input.collapsedProjectIds)

  const inboxGroup = (): SidebarMenuGroup => {
    if (!liveInbox) {
      return {
        domId: 'sidebar-nav-inbox',
        header: {
          collapsible: true,
          icon: 'inbox',
          label: t.shell('sidebar.inbox'),
          unreadWhenCollapsed: unreadBadge(input.threadsUnreadCount + input.unreadMessageCount),
        },
        id: 'inbox',
        items: {
          items: [
            {
              contextAction: input.markReadAction({ kind: 'threads' }, input.threadsUnreadCount),
              id: 'threads',
              kind: 'row',
              label: t.shell('sidebar.threads'),
              leading: { icon: 'conversations' },
              onSelect: () => input.onNavigateThreads(),
              selection: input.pathname === '/threads' || input.pathname === '/channels/inbox/threads'
                ? 'current'
                : undefined,
              unread: input.threadsUnreadCount,
            },
            {
              contextAction: input.markReadAction({ kind: 'messages' }, input.unreadMessageCount),
              id: 'unread-messages',
              kind: 'row',
              label: t.shell('sidebar.unreadMessages'),
              onSelect: () => input.onNavigateUnreadMessages(),
              selection: input.pathname === '/unread-messages' || input.pathname === '/channels/inbox/unread'
                ? 'current'
                : undefined,
              unread: input.unreadMessageCount,
            },
          ],
          status: 'ready',
        },
      }
    }

    const { activeRoute, mailAccounts, mailSummary, markInboxPending, markInboxScopeRead, tMail, unread } = liveInbox
    const summaryUnreadByKey = new Map(
      (mailSummary?.accounts ?? []).map((entry) => [`${entry.source}:${entry.accountId}`, entry]),
    )
    const totalMailUnread = mailSummary?.totalUnread ?? 0
    const threadsUnread = unread?.threadsUnreadTotal ?? input.threadsUnreadCount
    const projectsUnread = unread?.projectsUnreadTotal ?? 0
    const directUnread = unread?.directUnreadTotal ?? 0
    const sharedUnread = unread?.sharedUnreadTotal ?? 0
    const totalInboxUnread = totalMailUnread + threadsUnread + projectsUnread + directUnread + sharedUnread

    const mailRows: SidebarMenuRow[] = mailAccounts.map((account) => {
      const summary = summaryUnreadByKey.get(`${account.source}:${account.id}`)
      const status = summary?.status ?? (
        account.status === 'needs_reauthorization'
          ? 'needs_reauthorization'
          : account.status === 'active'
            ? 'ok'
            : 'degraded'
      )
      const accountUnread = summary?.unreadCount ?? 0
      const isPersonal = account.scope === 'personal'
      const isActiveAccount = activeRoute.source === account.source && activeRoute.accountId === account.id
      const accountTarget = mailPath({ accountId: account.id, source: account.source })

      return {
        children: sidebarBranch(SidebarMailFoldersBranch, {
          account,
          activeAccountId: activeRoute.accountId,
          activeFolder: activeRoute.folder,
          activeSource: activeRoute.source,
          onCompose: liveInbox.onComposeMail,
          onOpenPath: liveInbox.onOpenPath,
          onReconnect: liveInbox.onReconnectMail,
        }),
        childrenDomId: `sidebar-mail-folders-${account.id}`,
        expansion: {
          id: mailAccountExpansionId(account.source, account.id),
          labels: {
            collapse: tMail('inbox.collapseFolders', { email: account.address }),
            expand: tMail('inbox.expandFolders', { email: account.address }),
          },
          mode: 'toggle',
          startsExpanded: isActiveAccount,
        },
        id: `inbox:mail:${account.source}:${account.id}`,
        kind: 'row',
        label: account.label || account.address,
        leading: <MailProviderMark address={account.address} size={16} source={account.source} />,
        menu: {
          items: [
            {
              icon: 'pencilLine',
              id: `mail-compose-${account.id}`,
              label: tMail('mail.newEmail'),
              onPress: () => liveInbox.onComposeMail(account),
            },
            ...(status !== 'ok' ? [{
              icon: 'settings' as const,
              id: `mail-reconnect-${account.id}`,
              label: tMail('mail.reconnect'),
              onPress: () => liveInbox.onReconnectMail(account),
            }] : []),
          ],
          label: account.address,
        },
        onSelect: () => liveInbox.onOpenPath(accountTarget),
        prewarm: accountTarget,
        selection: isActiveAccount ? (activeRoute.folder ? 'ancestor' : 'current') : undefined,
        trailing: isPersonal || status !== 'ok' ? (
          <span className="inline-flex items-center gap-1">
            {isPersonal ? (
              <span title={tMail('inbox.onlyYou')}>
                <Icon name="lock" size="xs" />
              </span>
            ) : null}
            {status !== 'ok' ? (
              <span className="text-[color:var(--warn,#d97706)]" title={tMail('inbox.accountDegradedBadge')}>
                <Icon name="circleAlert" size="xs" />
              </span>
            ) : null}
          </span>
        ) : undefined,
        unread: accountUnread > 0 ? accountUnread : undefined,
      }
    })

    const channelUnreadItem = (
      entry: { channelId: string; href: string; label: string; unreadCount: number },
      prefix: string,
    ): SidebarMenuRow => ({
      contextAction: {
        disabled: markInboxPending || entry.unreadCount === 0,
        icon: 'check',
        id: `mark-inbox-channel-read-${entry.channelId}`,
        label: t.shell('sidebar.markInboxSectionRead'),
        onPress: () => markInboxScopeRead({ channelId: entry.channelId, scope: 'channel' }),
      },
      id: `${prefix}:${entry.channelId}`,
      kind: 'row',
      label: entry.label,
      leading: { icon: prefix === 'inbox:direct' ? 'message' : 'channel' },
      onSelect: () => liveInbox.onOpenPath(entry.href),
      prewarm: entry.href,
      unread: entry.unreadCount,
    })

    const items: SidebarMenuItem[] = [
      ...(mailAccounts.length >= 2 ? [{
        id: 'inbox:all-inboxes',
        kind: 'row' as const,
        label: tMail('inbox.allInboxes'),
        leading: { icon: 'mailboxes' as const },
        onSelect: () => liveInbox.onOpenPath(mailAllInboxesPath),
        prewarm: mailAllInboxesPath,
        selection: activeRoute.allInboxes ? 'current' as const : undefined,
        unread: totalMailUnread > 0 ? totalMailUnread : undefined,
      }] : []),
      ...(mailRows.length > 0 ? mailRows : [{
        id: 'inbox:connect-email',
        kind: 'row' as const,
        label: tMail('inbox.connectEmail'),
        leading: { icon: 'plus' as const },
        onSelect: liveInbox.onOpenMailConnections,
        tone: 'quiet' as const,
      }]),
      {
        contextAction: {
          disabled: markInboxPending || threadsUnread === 0,
          icon: 'check',
          id: 'mark-inbox-threads-read',
          label: t.shell('sidebar.markInboxSectionRead'),
          onPress: () => markInboxScopeRead({ scope: 'threads' }),
        },
        id: 'threads',
        kind: 'row',
        label: t.shell('sidebar.threads'),
        leading: { icon: 'conversations' },
        onSelect: () => liveInbox.onOpenPath('/channels/inbox/threads'),
        prewarm: '/channels/inbox/threads',
        selection: activeRoute.threads ? 'current' : undefined,
        unread: threadsUnread,
      },
      ...(projectsUnread > 0 && unread ? [{
        children: {
          items: unread.projects.map((project): SidebarMenuRow => ({
            children: {
              items: project.channels.map((ch) => channelUnreadItem(ch, `inbox:project:${project.projectId}`)),
              status: 'ready',
            },
            contextAction: {
              disabled: markInboxPending || project.unreadCount === 0,
              icon: 'check',
              id: `mark-inbox-project-read-${project.projectId}`,
              label: t.shell('sidebar.markInboxSectionRead'),
              onPress: () => markInboxScopeRead({ projectId: project.projectId, scope: 'project' }),
            },
            expansion: {
              id: `inbox:project-fold:${project.projectId}`,
              labels: {
                collapse: tMail('inbox.collapseFolders', { email: project.name }),
                expand: tMail('inbox.expandFolders', { email: project.name }),
              },
              mode: 'toggle',
              startsExpanded: true,
            },
            id: `inbox:project:${project.projectId}`,
            kind: 'row',
            label: project.name,
            leading: project.icon
              ? <ProjectAvatar avatarEmoji={project.icon} size={input.picture} token={input.token} />
              : { icon: 'folder' },
            onSelect: () => liveInbox.onOpenPath('/channels/inbox/unread?section=projects'),
            unread: project.unreadCount,
          })),
          status: 'ready' as const,
        },
        expansion: {
          id: 'inbox:projects-group',
          labels: {
            collapse: tMail('inbox.collapseSection', { section: tMail('inbox.projects') }),
            expand: tMail('inbox.expandSection', { section: tMail('inbox.projects') }),
          },
          mode: 'toggle' as const,
          startsExpanded: true,
        },
        id: 'inbox:projects',
        kind: 'row' as const,
        label: tMail('inbox.projects'),
        leading: { icon: 'folder' as const },
        onSelect: () => liveInbox.onOpenPath('/channels/inbox/unread?section=projects'),
        selection: activeRoute.unread ? 'ancestor' as const : undefined,
        unread: projectsUnread,
      }] : []),
      ...(directUnread > 0 && unread ? [{
        children: {
          items: unread.direct.map((ch) => channelUnreadItem(ch, 'inbox:direct')),
          status: 'ready' as const,
        },
        contextAction: {
          disabled: markInboxPending || directUnread === 0,
          icon: 'check' as const,
          id: 'mark-inbox-direct-read',
          label: t.shell('sidebar.markInboxSectionRead'),
          onPress: () => markInboxScopeRead({ scope: 'direct' }),
        },
        expansion: {
          id: 'inbox:direct-group',
          labels: {
            collapse: tMail('inbox.collapseSection', { section: tMail('inbox.direct') }),
            expand: tMail('inbox.expandSection', { section: tMail('inbox.direct') }),
          },
          mode: 'toggle' as const,
          startsExpanded: true,
        },
        id: 'inbox:direct',
        kind: 'row' as const,
        label: tMail('inbox.direct'),
        leading: { icon: 'message' as const },
        onSelect: () => liveInbox.onOpenPath('/channels/inbox/unread?section=direct'),
        selection: activeRoute.unread ? 'ancestor' as const : undefined,
        unread: directUnread,
      }] : []),
      ...(sharedUnread > 0 && unread ? [{
        children: {
          items: unread.shared.map((ch) => channelUnreadItem(ch, 'inbox:shared')),
          status: 'ready' as const,
        },
        contextAction: {
          disabled: markInboxPending || sharedUnread === 0,
          icon: 'check' as const,
          id: 'mark-inbox-shared-read',
          label: t.shell('sidebar.markInboxSectionRead'),
          onPress: () => markInboxScopeRead({ scope: 'shared' }),
        },
        expansion: {
          id: 'inbox:shared-group',
          labels: {
            collapse: tMail('inbox.collapseSection', { section: tMail('inbox.shared') }),
            expand: tMail('inbox.expandSection', { section: tMail('inbox.shared') }),
          },
          mode: 'toggle' as const,
          startsExpanded: true,
        },
        id: 'inbox:shared',
        kind: 'row' as const,
        label: tMail('inbox.shared'),
        leading: { icon: 'channel' as const },
        onSelect: () => liveInbox.onOpenPath('/channels/inbox/unread?section=shared'),
        selection: activeRoute.unread ? 'ancestor' as const : undefined,
        unread: sharedUnread,
      }] : []),
    ]

    return {
      domId: 'sidebar-nav-inbox',
      header: {
        action: {
          icon: 'mail',
          id: 'inbox-overview',
          label: tMail('inbox.openOverview'),
          onPress: () => liveInbox.onOpenPath('/channels/inbox'),
        },
        collapsible: true,
        icon: 'inbox',
        label: t.shell('sidebar.inbox'),
        unreadWhenCollapsed: unreadBadge(totalInboxUnread),
      },
      id: 'inbox',
      items: { items, status: 'ready' },
    }
  }

  const sections: Record<typeof SectionList[number], SidebarMenuGroup | undefined> = {
    inbox: inboxGroup(),
    starred: input.visibleStarredEntries.length === 0 ? undefined : {
      domId: 'sidebar-nav-starred',
      header: {
        icon: 'star' as const,
        label: t.shell('sidebar.starred'),
        contextAction: input.markReadAction({ kind: 'messages', channelIds: [...starred.keys()] }, starredUnread),
        unreadWhenCollapsed: unreadBadge(starredUnread),
      },
      id: 'starred',
      starActions: 'menu' as const,
      items: { items: input.visibleStarredEntries.map(starredEntry), status: 'ready' as const },
    },
    projects: {
      domId: 'sidebar-nav-projects',
      header: {
        action: {
          icon: 'plus',
          id: 'create-project',
          label: t.shell('projects.create'),
          onPress: input.onOpenCreateProject,
        },
        contextAction: input.markReadAction({
          kind: 'messages', projectIds: input.visibleSidebarProjects.map((project) => project.id),
        }, input.visibleSidebarProjects.reduce((sum, project) => sum + unreadIn(project.channels), 0)),
        label: t.shell('navigation.projects'),
        unreadWhenCollapsed: unreadBadge(input.visibleSidebarProjects.reduce(
          (sum, project) => sum + projectUnread(project), 0,
        )),
      },
      id: 'projects',
      items: {
        items: input.visibleSidebarProjects.length === 0
          ? [{ id: 'empty', kind: 'note', text: t.shell('projects.empty'), tone: 'quiet' }]
          : input.visibleSidebarProjects.map(projectRow),
        status: 'ready',
      },
    },
    channels: {
      domId: 'sidebar-nav-channels',
      header: {
        action: {
          icon: 'plus',
          id: 'create-channel',
          label: t.shell('sidebar.createChannel'),
          onPress: () => input.onOpenCreateChannel({ scope: 'standalone' }),
        },
        contextAction: input.markReadAction({
          kind: 'messages', channelIds: input.standaloneChannels.map((channel) => channel.id),
        }, unreadIn(input.standaloneChannels)),
        label: t.shell('sidebar.sharedChannels'),
        unreadWhenCollapsed: unreadBadge(unreadIn(input.standaloneChannels)),
      },
      id: 'channels',
      items: {
        items: sharedRooms.length ? sharedRooms : [{ id: 'empty', kind: 'note', text: t.shell('sidebar.noSharedChannels'), tone: 'quiet' }],
        status: 'ready',
      },
    },
    dms: {
      domId: 'sidebar-nav-direct-messages',
      header: {
        action: {
          icon: 'plus',
          id: 'new-chat',
          label: t.shell('sidebar.startNewChat'),
          onPress: input.onNavigateNewConversation,
        },
        contextAction: input.markReadAction({ kind: 'messages', channelIds: dmChannelIds }, directUnread),
        label: t.shell('sidebar.directMessages'),
        unreadWhenCollapsed: unreadBadge(directUnread),
      },
      id: 'dms',
      items: { items: directMessages, status: 'ready' },
    },
  }
  const groups = SectionList.flatMap(slot => sections[slot] ?? [])

  return {
    frame: 'aside',
    groups,
    id: 'channels',
    label: t.shell('navigation.channels'),
    scrollKey: 'sidebar:channel-list',
  }
}
