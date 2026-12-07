import { SectionList } from '../../../lib/interface/catalogue.generated'
import type {
  SidebarMenuCount,
  SidebarMenuGroup,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import type { SidebarPerson } from '../types'
import type { ChannelsMenuInput } from './input'
import { channelsMenuRows } from './rows'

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

  const sections: Record<typeof SectionList[number], SidebarMenuGroup | undefined> = {
    inbox: {
      id: 'inbox',
      items: {
        items: [
          {
            contextAction: input.markReadAction({ kind: 'threads' }, input.threadsUnreadCount),
            id: 'threads',
            kind: 'row',
            label: t.shell('sidebar.threads'),
            onSelect: () => input.onNavigateThreads(),
            selection: input.pathname === '/threads' || input.pathname === '/channels/inbox/threads' ? 'current' : undefined,
            unread: input.threadsUnreadCount,
          },
          {
            contextAction: input.markReadAction({ kind: 'messages' }, input.unreadMessageCount),
            id: 'unread-messages',
            kind: 'row',
            label: t.shell('sidebar.unreadMessages'),
            onSelect: () => input.onNavigateUnreadMessages(),
            selection: input.pathname === '/unread-messages' || input.pathname === '/channels/inbox/unread' ? 'current' : undefined,
            unread: input.unreadMessageCount,
          },
        ],
        status: 'ready',
      },
    },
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
