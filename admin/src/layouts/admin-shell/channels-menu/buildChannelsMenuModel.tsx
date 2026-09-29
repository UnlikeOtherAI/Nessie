import { agentDisplayName } from '../../../components/features/agents/agent-display-name'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { Icon } from '../../../components/primitives/icons'
import { AgentAvatar } from '../../../components/shared/AgentAvatar'
import type {
  SidebarMenuGroup,
  SidebarMenuItem,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { GroupDmSidebarLabel } from '../GroupDmSidebarLabel'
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
  const { currentChannelId, picture, t, token } = input
  const { agentRow, channelRow, personRow, personalAssistantRow, projectRow, starredEntry }
    = channelsMenuRows(input)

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

  const directMessages: SidebarMenuItem[] = [
    ...(assistantStarred ? [] : [personalAssistantRow()]),
    ...people(viewer ? [viewer] : []),
    ...input.sidebarProductAssistants
      .filter((assistant) => !input.starredChannelIds.has(assistant.dmChannelId))
      .map((assistant) => agentRow({
        agentId: assistant.agentId,
        channelId: assistant.dmChannelId,
        id: `assistant:${assistant.productSlug}`,
        leading: (
          <IdentityTile
            background="var(--accent-soft)"
            color="var(--thinking)"
            fallback={{
              glyph: assistant.iconGlyph ?? assistant.label.slice(0, 1).toUpperCase(),
              kind: 'glyph',
            }}
            imageUrl={null}
            label={assistant.label}
            size={picture}
          />
        ),
        name: assistant.label,
        onSelect: () => input.onNavigateChannel(assistant.dmChannelId),
        unread: input.unreadCountByChannelId.get(assistant.dmChannelId) ?? 0,
      })),
    ...input.sidebarAgentDms
      .filter((agent) =>
        !input.starredAgentIds.has(agent.id) && !input.starredChannelIds.has(agent.dmChannelId))
      .map((agent) => {
        const name = agentDisplayName({ ...(agent.displayIdentity ?? {}), name: agent.label }, t.agents)
        return agentRow({
          agentId: agent.agentId,
          channelId: agent.dmChannelId,
          id: `agent:${agent.id}`,
          leading: (
            <AgentAvatar
              agent={{ id: agent.id, name, role: '' }}
              agentId={agent.agentId}
              size={picture}
              token={token}
            />
          ),
          name,
          onSelect: () => input.onNavigateChannel(agent.dmChannelId),
          unread: input.unreadCountByChannelId.get(agent.dmChannelId) ?? 0,
        })
      }),
    ...input.sidebarGroupDms
      .filter((group) => !input.starredChannelIds.has(group.dmChannelId))
      .map((group): SidebarMenuRow => ({
        id: `group:${group.dmChannelId}`,
        kind: 'row',
        label: group.label,
        labelNode: <GroupDmSidebarLabel label={group.label} />,
        leading: (
          <IdentityTile
            background="var(--overlay)"
            color="var(--tx2)"
            fallback={{ icon: <Icon name="users" size="sm" />, kind: 'icon' }}
            imageUrl={null}
            label={group.label}
            size={picture}
          />
        ),
        onSelect: () => input.onNavigateChannel(group.dmChannelId),
        prewarm: `/channels/${group.dmChannelId}`,
        selection: group.dmChannelId === currentChannelId ? 'current' : undefined,
        unread: input.unreadCountByChannelId.get(group.dmChannelId) ?? 0,
      })),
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
            unread: input.unreadDirectMessageCount,
          },
        ],
        status: 'ready',
      },
    },
    ...(input.visibleStarredEntries.length === 0 ? [] : [{
      domId: 'sidebar-nav-starred',
      header: { icon: 'star' as const, label: t.shell('sidebar.starred') },
      id: 'starred',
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
