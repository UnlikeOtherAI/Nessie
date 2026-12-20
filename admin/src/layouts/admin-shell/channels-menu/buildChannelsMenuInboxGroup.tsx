import { Icon } from '../../../components/primitives/icons'
import { MailProviderMark } from '../../../components/shared/MailProviderMark'
import { ProjectAvatar } from '../../../components/shared/ProjectAvatar'
import {
  sidebarBranch,
  type SidebarMenuCount,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { mailAllInboxesPath, mailPath } from '../../../facades/mail/hooks'
import type { ChannelsMenuInput, LiveInboxMenuContext } from './input'
import { SidebarMailFoldersBranch } from './SidebarMailFoldersBranch'
import { mailAccountExpansionId } from './useChannelsMenuExpansion'

type UnreadBadge = (count: number) => SidebarMenuCount | undefined

const buildLegacyInboxGroup = (
  input: ChannelsMenuInput,
  unreadBadge: UnreadBadge,
): SidebarMenuGroup => {
  const { t } = input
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

export const buildChannelsMenuInboxGroup = ({
  input,
  liveInbox,
  unreadBadge,
}: {
  input: ChannelsMenuInput
  liveInbox: LiveInboxMenuContext | undefined
  unreadBadge: UnreadBadge
}): SidebarMenuGroup => {
  if (!liveInbox) return buildLegacyInboxGroup(input, unreadBadge)

  const { t } = input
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
            <span className="text-[color:var(--warning)]" title={tMail('inbox.accountDegradedBadge')}>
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
    selection: input.currentChannelId === entry.channelId ? 'current' : undefined,
    unread: entry.unreadCount,
  })

  const directLabelByChannelId = new Map<string, string>()
  for (const entry of [
    ...input.sidebarPeople,
    ...input.sidebarAgentDms,
    ...input.sidebarGroupDms,
    ...input.sidebarProductAssistants,
  ]) {
    const label = entry.label.trim()
    if (entry.dmChannelId && label) directLabelByChannelId.set(entry.dmChannelId, label)
  }

  const projectChannelActive = Boolean(
    unread?.projects.some((project) => project.channels.some((ch) => ch.channelId === input.currentChannelId)),
  )
  const directChannelActive = Boolean(unread?.direct.some((ch) => ch.channelId === input.currentChannelId))
  const sharedChannelActive = Boolean(unread?.shared.some((ch) => ch.channelId === input.currentChannelId))
  const showConnectEmail = mailRows.length === 0 && !liveInbox.mailAccountsPending && !liveInbox.mailAccountsError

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
    ...mailRows,
    ...(showConnectEmail ? [{
      id: 'inbox:connect-email',
      kind: 'row' as const,
      label: tMail('inbox.connectEmail'),
      leading: { icon: 'plus' as const },
      onSelect: liveInbox.onOpenMailConnections,
      tone: 'quiet' as const,
    }] : []),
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
        items: unread.projects.map((project): SidebarMenuRow => {
          const projectPath = `/channels/inbox/projects/${encodeURIComponent(project.projectId)}`
          const hasActiveChannel = project.channels.some((ch) => ch.channelId === input.currentChannelId)
          return {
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
            onSelect: () => liveInbox.onOpenPath(projectPath),
            prewarm: projectPath,
            selection: activeRoute.projectId === project.projectId
              ? 'current'
              : hasActiveChannel
                ? 'ancestor'
                : undefined,
            unread: project.unreadCount,
          }
        }),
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
      prewarm: '/channels/inbox/unread?section=projects',
      selection: activeRoute.projectId || projectChannelActive
        ? 'ancestor' as const
        : activeRoute.unread && activeRoute.section === 'projects'
          ? 'current' as const
          : undefined,
      unread: projectsUnread,
    }] : []),
    ...(directUnread > 0 && unread ? [{
      children: {
        items: unread.direct.map((ch) => channelUnreadItem(
          { ...ch, label: directLabelByChannelId.get(ch.channelId) ?? ch.label },
          'inbox:direct',
        )),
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
      onSelect: () => liveInbox.onOpenPath('/channels/inbox/direct'),
      prewarm: '/channels/inbox/direct',
      selection: activeRoute.direct
        ? 'current' as const
        : directChannelActive
          ? 'ancestor' as const
          : undefined,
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
      onSelect: () => liveInbox.onOpenPath('/channels/inbox/shared'),
      prewarm: '/channels/inbox/shared',
      selection: activeRoute.shared
        ? 'current' as const
        : sharedChannelActive
          ? 'ancestor' as const
          : undefined,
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
