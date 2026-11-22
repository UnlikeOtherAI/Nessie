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
    channelRow,
    groupDmRow,
    personRow,
    personalAssistantRow,
    productAssistantRow,
    projectRow,
    projectUnread,
    starredEntry,
    starredUnread,
    unreadIn,
  } = channelsMenuRows(input)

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

  const directMessages: SidebarMenuRow[] = [
    ...(assistantStarred ? [] : [personalAssistantRow()]),
    ...people(viewer ? [viewer] : []),
    ...input.sidebarProductAssistants
      .filter((assistant) => !input.starredChannelIds.has(assistant.dmChannelId))
      .map(productAssistantRow),
    ...input.sidebarAgentDms
      .filter((agent) =>
        !input.starredAgentIds.has(agent.id) && !input.starredChannelIds.has(agent.dmChannelId))
      .map(agentDmRow),
    ...input.sidebarGroupDms
      .filter((group) => !input.starredChannelIds.has(group.dmChannelId))
      .map(groupDmRow),
    ...people(input.sidebarPeople.filter((person) => !person.isViewer)),
  ]

  const groups: SidebarMenuGroup[] = [
    {
      id: 'top',
      items: {
        items: [
          {
            id: 'threads',
            kind: 'row',
            label: t.shell('sidebar.threads'),
            onSelect: () => input.onNavigateThreads(),
            selection: input.pathname === '/threads' ? 'current' : undefined,
            unread: input.threadsUnreadCount,
          },
          {
            id: 'unread-messages',
            kind: 'row',
            label: t.shell('sidebar.unreadMessages'),
            onSelect: () => input.onNavigateUnreadMessages(),
            selection: input.pathname === '/unread-messages' ? 'current' : undefined,
            unread: input.unreadMessageCount,
          },
          {
            // Who in the team is free: the people of these conversations, by their time.
            id: 'calendar',
            kind: 'row',
            label: t.shell('sidebar.calendar'),
            onSelect: () => input.onNavigateCalendar(),
            selection: input.pathname === '/calendar' ? 'current' : undefined,
          },
        ],
        status: 'ready',
      },
    },
    ...(input.visibleStarredEntries.length === 0 ? [] : [{
      domId: 'sidebar-nav-starred',
      header: {
        icon: 'star' as const,
        label: t.shell('sidebar.starred'),
        unreadWhenCollapsed: unreadBadge(starredUnread()),
      },
      id: 'starred',
      starActions: 'menu' as const,
      items: { items: input.visibleStarredEntries.map(starredEntry), status: 'ready' as const },
    }]),
    {
      domId: 'sidebar-nav-projects',
      header: {
        action: {
          icon: 'plus',
          id: 'create-project',
          label: t.shell('projects.create'),
          onPress: input.onOpenCreateProject,
        },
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
    {
      domId: 'sidebar-nav-channels',
      header: {
        action: {
          icon: 'plus',
          id: 'create-channel',
          label: t.shell('sidebar.createChannel'),
          onPress: () => input.onOpenCreateChannel({ scope: 'standalone' }),
        },
        label: t.shell('sidebar.sharedChannels'),
        unreadWhenCollapsed: unreadBadge(unreadIn(input.standaloneChannels)),
      },
      id: 'channels',
      items: {
        items: input.standaloneChannels.length === 0
          ? [{ id: 'empty', kind: 'note', text: t.shell('sidebar.noSharedChannels'), tone: 'quiet' }]
          : input.standaloneChannels.map((channel) =>
            channelRow(channel, input.starredChannelIds.has(channel.id))),
        status: 'ready',
      },
    },
    {
      domId: 'sidebar-nav-direct-messages',
      header: {
        action: {
          icon: 'plus',
          id: 'new-chat',
          label: t.shell('sidebar.startNewChat'),
          onPress: input.onNavigateNewConversation,
        },
        label: t.shell('sidebar.directMessages'),
        unreadWhenCollapsed: unreadBadge(directMessages.reduce((sum, row) => sum + (row.unread ?? 0), 0)),
      },
      id: 'dms',
      items: { items: directMessages, status: 'ready' },
    },
  ]

  return {
    frame: 'aside',
    groups,
    id: 'channels',
    label: t.shell('navigation.channels'),
    scrollKey: 'sidebar:channel-list',
  }
}
