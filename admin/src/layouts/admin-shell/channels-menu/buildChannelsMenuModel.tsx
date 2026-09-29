import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'

import {
  SidebarConversationsBranch,
} from '../../../components/features/agents/conversations/SidebarConversationsBranch'
import { agentDisplayName } from '../../../components/features/agents/agent-display-name'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { Icon } from '../../../components/primitives/icons'
import { ProjectAvatar } from '../../../components/primitives/ProjectAvatar'
import { UserStatusEmoji } from '../../../components/primitives/UserStatusEmoji'
import { AgentAvatar } from '../../../components/shared/AgentAvatar'
import { isProtectedRoom } from '../../../components/shared/RoomVisibilityGlyph'
import {
  sidebarBranch,
  type SidebarMenuGroup,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { UserAvatar } from '../../../components/shared/UserAvatar'
import type { AgentRecord, ChannelRecord } from '../../../lib/api-client'
import { GroupDmSidebarLabel } from '../GroupDmSidebarLabel'
import type {
  CreateChannelTarget,
  SidebarAgentDm,
  SidebarGroupDm,
  SidebarPerson,
  SidebarProductAssistant,
  SidebarProject,
  StarredItem,
  VisibleStarredEntry,
} from '../types'
import { agentExpansionId, projectExpansionId } from './useChannelsMenuExpansion'

export type ChannelsMenuInput = {
  activeDmChannelId?: string
  attentionCountByProjectId: Map<string, number>
  collapsedProjectIds: ReadonlySet<string>
  currentChannelId?: string
  currentProjectId?: string
  /** A person's status as it is now. */
  getPresence: (userId: string) => { statusEmoji: string | null; statusLabel: string | null } | null
  onNavigateAgent: (agentId: string) => void
  onNavigateChannel: (channelId: string) => void
  onNavigateDm: (userId: string) => void
  onNavigateNewConversation: () => void
  onNavigateProject: (projectId: string) => void
  onNavigateThreads: () => void
  onNavigateUnreadMessages: () => void
  onOpenCreateChannel: (target?: CreateChannelTarget) => void
  onOpenCreateProject: () => void
  onOpenPersonalAssistant: () => void
  onOpenProjectSettings: (projectId: string) => void
  onToggleStar: (type: StarredItem['type'], id: string) => void
  pathname: string
  personalAssistantAgent: AgentRecord | null
  personalAssistantBootstrapping: boolean
  personalAssistantChannelId?: string
  personalAssistantUnreadCount: number
  /** The size a picture is drawn at: the leading box's own. */
  picture: number
  /** The conversation on screen, when the room on screen is showing one. */
  selectedThreadId: string | null
  sidebarAgentDms: SidebarAgentDm[]
  sidebarGroupDms: SidebarGroupDm[]
  sidebarPeople: SidebarPerson[]
  sidebarProductAssistants: SidebarProductAssistant[]
  standaloneChannels: ChannelRecord[]
  starredAgentIds: Set<string>
  starredChannelIds: Set<string>
  starredProjectIds: Set<string>
  starredUserIds: Set<string>
  t: {
    agents: TFunction<'agents'>
    common: TFunction<'common'>
    conversations: TFunction<'agentConversations'>
    shell: TFunction<'shell'>
  }
  teamIdByProjectId: Map<string, string>
  threadsUnreadCount: number
  token: string | null
  /** Inside the native shell, where a person's picture carries their presence. */
  touch: boolean
  unreadCountByChannelId: Map<string, number>
  unreadDirectMessageCount: number
  visibleSidebarProjects: SidebarProject[]
  visibleStarredEntries: VisibleStarredEntry[]
}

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
  const { currentChannelId, picture, selectedThreadId, t, token } = input

  const star = (type: StarredItem['type'], id: string, name: string, starred: boolean) => ({
    label: t.shell(starred ? 'sidebar.unstar' : 'sidebar.star', { name }),
    onToggle: () => input.onToggleStar(type, id),
    starred,
  })

  /** A room holding conversations is the current row until one of them is. */
  const roomSelection = (channelId: string | undefined): SidebarMenuRow['selection'] => {
    if (!channelId || channelId !== currentChannelId) return undefined
    return selectedThreadId ? 'ancestor' : 'current'
  }

  const channelMark = (channel: ChannelRecord): SidebarMenuRow['leading'] =>
    (isProtectedRoom(channel.visibility)
      ? <Icon name="lock" title={t.common('visibility.protectedChannel')} />
      : { icon: 'channel' })

  const channelRow = (channel: ChannelRecord, starred: boolean, prefix = ''): SidebarMenuRow => ({
    id: `${prefix}channel:${channel.id}`,
    kind: 'row',
    label: channel.label,
    labelNode: <GroupDmSidebarLabel label={channel.label} />,
    leading: channelMark(channel),
    onSelect: () => input.onNavigateChannel(channel.id),
    prewarm: `/channels/${channel.id}`,
    selection: channel.id === currentChannelId ? 'current' : undefined,
    star: star('channel', channel.id, channel.label, starred),
    unread: channel.unreadCount,
  })

  /** An agent's DM, with its conversations under it when the agent is known. */
  const agentRow = (options: {
    agentId: string | null | undefined
    channelId: string | undefined
    id: string
    /** What the row is called, where that is not the agent's name. */
    label?: string
    labelNode?: ReactNode
    leading: SidebarMenuRow['leading']
    name: string
    onSelect: () => void
    /** Where the row leads when the agent has no DM to warm. */
    prewarm?: string
    star?: SidebarMenuRow['star']
    trailing?: ReactNode
    unread: number | undefined
  }): SidebarMenuRow => {
    const { agentId, channelId, name } = options
    const selected = Boolean(channelId && channelId === currentChannelId)
    return {
      id: options.id,
      kind: 'row',
      label: options.label ?? name,
      labelNode: options.labelNode,
      leading: options.leading,
      onSelect: options.onSelect,
      prewarm: channelId ? `/channels/${channelId}` : options.prewarm,
      selection: roomSelection(channelId),
      star: options.star,
      trailing: options.trailing,
      unread: options.unread,
      ...(agentId && channelId ? {
        children: sidebarBranch(SidebarConversationsBranch, {
          agentId, agentName: name, channelId, selected,
        }),
        childrenDomId: `sidebar-agent-sessions-${agentId}`,
        expansion: {
          id: agentExpansionId(agentId),
          labels: {
            collapse: t.conversations('sidebar.collapse', { name }),
            expand: t.conversations('sidebar.expand', { name }),
          },
          mode: 'toggle' as const,
          startsExpanded: selected,
        },
      } : {}),
    }
  }

  const personRow = (person: SidebarPerson, starred: boolean, prefix = ''): SidebarMenuRow => {
    const presence = input.getPresence(person.id)
    const active = Boolean(person.dmChannelId && input.activeDmChannelId === person.dmChannelId)
    return {
      hint: person.isViewer ? t.shell('sidebar.you') : undefined,
      id: `${prefix}user:${person.id}`,
      kind: 'row',
      label: person.label,
      labelSuffix: (
        <UserStatusEmoji statusEmoji={presence?.statusEmoji} statusLabel={presence?.statusLabel} />
      ),
      leading: (
        <UserAvatar
          avatarAttachmentId={person.avatarAttachmentId ?? undefined}
          avatarUrl={person.avatarUrl ?? undefined}
          displayName={person.label}
          presenceRingWidth={input.touch ? 3 : undefined}
          ringColor={input.touch ? 'var(--sb)' : undefined}
          showPresence={input.touch}
          showStatus={false}
          size={picture}
          token={token}
          userId={person.id}
        />
      ),
      onSelect: () => input.onNavigateDm(person.id),
      // A person with no DM channel yet has nothing to warm: opening the
      // conversation creates it, so there is no id to fetch.
      prewarm: person.dmChannelId ? `/channels/${person.dmChannelId}` : undefined,
      selection: active ? 'current' : undefined,
      star: star('user', person.id, person.label, starred),
      unread: person.dmChannelId ? input.unreadCountByChannelId.get(person.dmChannelId) ?? 0 : 0,
    }
  }

  const projectSelection = (projectId: string): SidebarMenuRow['selection'] => {
    if (projectId !== input.currentProjectId) return undefined
    return currentChannelId ? 'ancestor' : 'current'
  }

  const projectPicture = (project: SidebarProject): ReactNode => (
    <ProjectAvatar
      avatarAttachmentId={project.avatarAttachmentId}
      avatarEmoji={project.avatarEmoji}
      size={picture}
      token={token}
    />
  )

  const unreadIn = (channels: readonly ChannelRecord[]): number =>
    channels.reduce((total, channel) => total + (channel.unreadCount ?? 0), 0)

  const projectRow = (project: SidebarProject): SidebarMenuRow => {
    const collapsed = input.collapsedProjectIds.has(project.id)
    const waiting = unreadIn(project.channels) + (input.attentionCountByProjectId.get(project.id) ?? 0)
    return {
      children: {
        items: project.channels.length === 0
          ? [{ id: 'empty', kind: 'note', text: t.shell('projects.noChannels'), tone: 'quiet' }]
          : project.channels.map((channel) =>
            channelRow(channel, input.starredChannelIds.has(channel.id))),
        status: 'ready',
      },
      childrenDomId: `sidebar-project-${project.id}-channels`,
      emphasis: 'strong',
      expansion: {
        id: projectExpansionId(project.id),
        labels: {
          collapse: t.shell('projects.collapseChannels', { name: project.name }),
          expand: t.shell('projects.expandChannels', { name: project.name }),
        },
        mode: 'toggle',
        startsExpanded: true,
      },
      id: `project:${project.id}`,
      kind: 'row',
      label: project.name,
      leading: projectPicture(project),
      menu: {
        items: [
          {
            icon: 'plus',
            id: 'add-channel',
            label: t.shell('projects.addChannel'),
            onPress: () => input.onOpenCreateChannel({
              projectId: project.id,
              projectName: project.name,
              teamId: input.teamIdByProjectId.get(project.id),
            }),
          },
          {
            icon: 'settings',
            id: 'settings',
            label: t.shell('overhaul.projectSettings'),
            onPress: () => input.onOpenProjectSettings(project.id),
          },
        ],
        label: t.shell('projects.actionsFor', { name: project.name }),
      },
      onSelect: () => input.onNavigateProject(project.id),
      prewarm: `/projects/${project.id}`,
      selection: projectSelection(project.id),
      star: star('project', project.id, project.name, input.starredProjectIds.has(project.id)),
      // What is waiting inside a closed project is said on the project; an
      // open one says it on the channels themselves.
      unread: collapsed ? waiting : undefined,
    }
  }

  // The Personal Assistant is a fixed product blueprint, so its row is called
  // by the interface's name for it. Agent-authored names remain verbatim.
  const assistantTitle = t.agents('personalAssistant.title')
  const assistantName = input.personalAssistantAgent
    ? agentDisplayName(input.personalAssistantAgent, t.agents)
    : assistantTitle

  const personalAssistantRow = (): SidebarMenuRow => {
    const agent = input.personalAssistantAgent
    return agentRow({
      agentId: agent?.id,
      channelId: input.personalAssistantChannelId,
      id: 'assistant',
      label: assistantTitle,
      // Drawn in the same box before the assistant's own record has loaded,
      // so the row does not change shape as it resolves.
      leading: agent ? (
        <AgentAvatar agent={{ ...agent, name: assistantName }} size={picture} token={token} />
      ) : (
        <IdentityTile
          background="var(--accent-soft)"
          color="var(--thinking)"
          fallback={{ icon: <Icon name="bot" size="sm" />, kind: 'icon' }}
          imageUrl={null}
          label={assistantTitle}
          size={picture}
        />
      ),
      name: assistantName,
      onSelect: input.onOpenPersonalAssistant,
      star: agent ? star('agent', agent.id, assistantTitle, false) : undefined,
      // While the assistant is being set up the row says so, in the place its
      // count would stand.
      trailing: input.personalAssistantBootstrapping ? (
        <span className="h-4 w-4 animate-spin rounded-full border border-[var(--overlay-strong)] border-t-[var(--on-accent)]" />
      ) : undefined,
      unread: input.personalAssistantBootstrapping ? undefined : input.personalAssistantUnreadCount,
    })
  }

  const starredEntry = (entry: VisibleStarredEntry): SidebarMenuItem => {
    if (entry.type === 'agent') {
      const { agent } = entry
      const name = agentDisplayName(agent, t.agents)
      const channelId = agent.agentKind === 'personal_assistant'
        ? input.personalAssistantChannelId
        : agent.homeChannelId
          ?? input.sidebarAgentDms.find((dm) => dm.agentId === agent.id)?.dmChannelId
      return agentRow({
        agentId: channelId ? agent.id : null,
        channelId,
        id: `starred:agent:${agent.id}`,
        leading: <AgentAvatar agent={{ ...agent, name }} size={picture} token={token} />,
        name,
        onSelect: () => (channelId ? input.onNavigateChannel(channelId) : input.onNavigateAgent(agent.id)),
        prewarm: `/admin/agents/${agent.id}`,
        star: star('agent', agent.id, name, true),
        unread: undefined,
      })
    }
    if (entry.type === 'channel') {
      const { channel } = entry
      // A starred agent DM is a room and an agent's doorway both.
      const agentId = channel.id === input.personalAssistantChannelId
        ? input.personalAssistantAgent?.id
        : input.sidebarAgentDms.find((dm) => dm.dmChannelId === channel.id)?.agentId
      return agentRow({
        agentId,
        channelId: channel.id,
        id: `starred:channel:${channel.id}`,
        labelNode: <GroupDmSidebarLabel label={channel.label} />,
        leading: channelMark(channel),
        name: channel.label,
        onSelect: () => input.onNavigateChannel(channel.id),
        star: star('channel', channel.id, channel.label, true),
        unread: channel.unreadCount,
      })
    }
    if (entry.type === 'project') {
      const { channels, project } = entry
      return {
        children: {
          items: channels.map((channel) => channelRow(channel, true, `starred:${project.id}:`)),
          status: 'ready',
        },
        emphasis: 'strong',
        expansion: { mode: 'open' },
        id: `starred:project:${project.id}`,
        kind: 'row',
        label: project.name,
        leading: projectPicture(project),
        onSelect: () => input.onNavigateProject(project.id),
        prewarm: `/projects/${project.id}`,
        selection: projectSelection(project.id),
        // A project listed for a starred channel inside it is not itself starred.
        star: entry.starred ? star('project', project.id, project.name, true) : undefined,
        unread: unreadIn(channels),
      }
    }
    return personRow(entry.person, true, 'starred:')
  }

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
            onSelect: input.onNavigateThreads,
            selection: input.pathname === '/threads' ? 'current' : undefined,
            unread: input.threadsUnreadCount,
          },
          {
            id: 'unread-messages',
            kind: 'row',
            label: t.shell('sidebar.unreadMessages'),
            onSelect: input.onNavigateUnreadMessages,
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
