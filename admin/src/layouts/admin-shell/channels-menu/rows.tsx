import { AgentAvailability } from '../../../components/shared/AgentAvailability'
import type { AgentRecord } from '../../../lib/api-client'
import type { ReactNode } from 'react'

import { agentDisplayName } from '../../../facades/agents/agent-display-name'
import { IdentityTile } from '../../../components/primitives/IdentityTile'
import { Icon } from '../../../components/primitives/icons'
import { ProjectAvatar } from '../../../components/shared/ProjectAvatar'
import { UserStatusEmoji } from '../../../components/primitives/UserStatusEmoji'
import { AgentAvatar } from '../../../components/shared/AgentAvatar'
import { isProtectedRoom } from '../../../components/shared/RoomVisibilityGlyph'
import {
  sidebarBranch,
  type SidebarMenuItem,
  type SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { UserAvatar } from '../../../components/shared/UserAvatar'
import { countUnreadChannelMessages as unreadIn } from '../../../facades/channels/unread-count'
import type { ChannelRecord } from '../../../lib/api-client'
import { GroupDmSidebarLabel } from '../GroupDmSidebarLabel'
import type {
  SidebarAgentDm,
  SidebarGroupDm,
  SidebarPerson,
  SidebarProductAssistant,
  SidebarProject,
  StarredItem,
  VisibleStarredEntry,
} from '../types'
import type { ChannelsMenuInput } from './input'
import { SidebarConversationsBranch } from './SidebarConversationsBranch'
import { agentExpansionId, projectExpansionId } from './useChannelsMenuExpansion'

/**
 * Each kind of row the Channels menu lists, built one way wherever it is
 * listed: a person is the same row in Starred and in Direct messages, and a
 * channel the same under a project, among the shared channels and starred.
 */
export const channelsMenuRows = (input: ChannelsMenuInput) => {
  const { currentChannelId, picture, selectedThreadId, t, token } = input

  const markChannelRead = (channelId: string, count = input.unreadCountByChannelId.get(channelId) ?? 0) =>
    input.markReadAction({ kind: 'messages', channelIds: [channelId] }, count)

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
    contextAction: markChannelRead(channel.id, channel.unreadCount),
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

  /**
   * An agent's DM, with its conversations under it when the agent is known
   * and the reader prefers Tree. In Classic the row is plain: the DM lists
   * its conversations itself. The exception is a DM whose page cannot
   * (`treeInClassic`), where the tree stays.
   */
  const agentRow = (options: {
    agentId: string | null | undefined
    channelId: string | undefined
    id: string
    /** What the row is called, where that is not the agent's name. */
    label?: string
    labelNode?: ReactNode
    localInference?: Pick<AgentRecord, 'provider' | 'localInferenceBindingId' | 'systemManaged'>
    leading: ReactNode
    name: string
    onSelect: () => void
    /** Where the row leads when the agent has no DM to warm. */
    prewarm?: string
    star?: SidebarMenuRow['star']
    /**
     * The DM's page draws no list of this agent's conversations, so the tree
     * under its row is the only doorway to them and stays in either style. A
     * product assistant's DM is such a page: a room cannot place it, so the
     * page resolves no agent and draws neither the column nor the home.
     */
    treeInClassic?: boolean
    accessories?: SidebarMenuRow['accessories']
    trailing?: ReactNode
    unread: number | undefined
  }): SidebarMenuRow => {
    const { agentId, channelId, name } = options
    const selected = Boolean(channelId && channelId === currentChannelId)
    return {
      contextAction: channelId ? markChannelRead(channelId, options.unread) : undefined,
      id: options.id,
      kind: 'row',
      label: options.label ?? name,
      labelNode: options.labelNode,
      leading: agentId && options.localInference ? (
        <span className="relative inline-flex shrink-0">
          {options.leading}
          <AgentAvailability
            agentId={agentId} canRepair={false} compact
            className={[
              'absolute -bottom-px -right-px rounded-full',
              input.touch ? 'ring-[3px] ring-[color:var(--sb)]' : 'ring-2 ring-[color:var(--panel)]',
            ].join(' ')}
            provider={options.localInference.provider} localBindingId={options.localInference.localInferenceBindingId}
            systemManaged={options.localInference.systemManaged}
          />
        </span>
      ) : options.leading,
      onSelect: options.onSelect,
      prewarm: channelId ? `/channels/${channelId}` : options.prewarm,
      selection: roomSelection(channelId),
      star: options.star,
      accessories: options.accessories,
      trailing: options.trailing,
      unread: options.unread,
      ...(agentId && channelId && (input.navigationStyle === 'tree' || options.treeInClassic) ? {
        children: sidebarBranch(SidebarConversationsBranch, {
          agentId, agentName: name, channelId, selected, openFromMenu: input.openFromMenu,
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
      contextAction: person.dmChannelId ? markChannelRead(person.dmChannelId) : undefined,
      hint: person.isViewer ? t.shell('sidebar.you') : undefined,
      id: `${prefix}user:${person.id}`,
      kind: 'row',
      label: person.label,
      accessories: presence?.statusEmoji
        ? [{ label: presence.statusLabel || presence.statusEmoji, text: presence.statusEmoji }]
        : undefined,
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

  const projectUnread = (project: SidebarProject): number =>
    unreadIn(project.channels) + (input.attentionCountByProjectId.get(project.id) ?? 0)

  const roomRows = (channels: ChannelRecord[], projectId: string | null): SidebarMenuRow[] => {
    const listed = new Set(channels.map(channel => channel.id))
    return [...channels.map(channel => channelRow(channel, input.starredChannelIds.has(channel.id))),
      ...(input.lockedChannels ?? [])
        .filter(room => room.projectId === projectId && !listed.has(room.id)).map(room => ({
        kind: 'row' as const, id: `channel:${room.id}`, label: room.label,
        leading: <Icon name="lock" title={t.common('visibility.protectedChannel')} />,
        onSelect: () => input.onNavigateChannel(room.id), selection: roomSelection(room.id),
      }))]
  }

  const projectRow = (project: SidebarProject): SidebarMenuRow => {
    const rooms = roomRows(project.channels, project.id)
    const collapsed = input.collapsedProjectIds.has(project.id)
    return {
      children: {
        items: rooms.length ? rooms : [{ id: 'empty', kind: 'note', text: t.shell('projects.noChannels'), tone: 'quiet' }],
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
      contextAction: input.markReadAction(
        { kind: 'messages', projectIds: [project.id] },
        unreadIn(project.channels),
      ),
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
      unread: collapsed ? projectUnread(project) : undefined,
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
      localInference: agent ?? undefined,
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
      onSelect: () => input.onOpenPersonalAssistant(),
      star: agent ? star('agent', agent.id, assistantTitle, false) : undefined,
      // While the assistant is being set up the row says so, in the place its
      // count would stand.
      accessories: input.personalAssistantBootstrapping
        ? [{ label: t.common('loading'), progress: true }]
        : undefined,
      trailing: input.personalAssistantBootstrapping ? (
        <span className="h-4 w-4 animate-spin rounded-full border border-[var(--overlay-strong)] border-t-[var(--on-accent)]" />
      ) : undefined,
      unread: input.personalAssistantBootstrapping ? undefined : input.personalAssistantUnreadCount,
    })
  }

  const productAssistantRow = (assistant: SidebarProductAssistant): SidebarMenuRow => agentRow({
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
    treeInClassic: true,
    unread: input.unreadCountByChannelId.get(assistant.dmChannelId) ?? 0,
  })

  const agentDmRow = (agent: SidebarAgentDm): SidebarMenuRow => {
    const name = agentDisplayName({ ...(agent.displayIdentity ?? {}), name: agent.label }, t.agents)
    return agentRow({
      agentId: agent.agentId,
      channelId: agent.dmChannelId,
      id: `agent:${agent.id}`,
      localInference: agent.localInference,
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
  }

  const groupDmRow = (group: SidebarGroupDm): SidebarMenuRow => ({
    contextAction: markChannelRead(group.dmChannelId),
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
  })

  /**
   * The row Direct messages draws for a DM, whoever it is with, so a starred
   * one keeps its picture and — an agent's — its conversations. A DM is never
   * drawn as a channel: its `#` said "room" where the reader had starred
   * somebody.
   */
  const directMessageRow = (channel: ChannelRecord): SidebarMenuRow | undefined => {
    if (channel.type !== 'dm') return undefined
    if (channel.id === input.personalAssistantChannelId) return personalAssistantRow()
    const assistant = input.sidebarProductAssistants.find((held) => held.dmChannelId === channel.id)
    if (assistant) return productAssistantRow(assistant)
    const agent = input.sidebarAgentDms.find((held) => held.dmChannelId === channel.id)
    if (agent) return agentDmRow(agent)
    if (channel.isGroupDm === true) return groupDmRow({ dmChannelId: channel.id, label: channel.label })
    if (!channel.dmUserId) return undefined
    const person = input.sidebarPeople.find((held) => held.dmChannelId === channel.id)
      ?? { dmChannelId: channel.id, id: channel.dmUserId, label: channel.label }
    return personRow(person, true)
  }

  const starredAgentRoom = (agent: Extract<VisibleStarredEntry, { type: 'agent' }>['agent']) =>
    agent.agentKind === 'personal_assistant'
      ? input.personalAssistantChannelId
      : agent.homeChannelId ?? input.sidebarAgentDms.find((dm) => dm.agentId === agent.id)?.dmChannelId

  const starredEntry = (entry: VisibleStarredEntry): SidebarMenuItem => {
    if (entry.type === 'agent') {
      const { agent } = entry
      const name = agentDisplayName(agent, t.agents)
      const channelId = starredAgentRoom(agent)
      return agentRow({
        agentId: channelId ? agent.id : null,
        channelId,
        id: `starred:agent:${agent.id}`,
        localInference: agent,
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
      // Starred holds the row the room is listed by elsewhere; only its id and
      // the star it toggles are Starred's own.
      const listed = directMessageRow(channel) ?? channelRow(channel, true)
      return {
        ...listed,
        id: `starred:channel:${channel.id}`,
        star: star('channel', channel.id, listed.label, true),
      }
    }
    if (entry.type === 'project') {
      const { channels, project } = entry
      return {
        children: {
          items: channels.map((channel) =>
            channelRow(channel, input.starredChannelIds.has(channel.id), `starred:${project.id}:`)),
          status: 'ready',
        },
        emphasis: 'strong',
        expansion: { mode: 'open' },
        contextAction: input.markReadAction(
          { kind: 'messages', channelIds: channels.map((channel) => channel.id) },
          unreadIn(channels),
        ),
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

  const starredRooms = (): Map<string, number> => {
    // A conversation can be starred by its room or by the person or agent in it.
    const rooms = new Map<string, number>()
    const include = (id: string | undefined, fallback?: number) => {
      if (id) rooms.set(id, input.unreadCountByChannelId.get(id) ?? fallback ?? rooms.get(id) ?? 0)
    }
    for (const entry of input.visibleStarredEntries) {
      if (entry.type === 'project') {
        for (const channel of entry.channels) include(channel.id, channel.unreadCount)
      } else if (entry.type === 'channel') {
        include(entry.channel.id, entry.channel.unreadCount)
      } else if (entry.type === 'user') {
        include(entry.person.dmChannelId)
      } else {
        include(starredAgentRoom(entry.agent), entry.agent.agentKind === 'personal_assistant'
          ? input.personalAssistantUnreadCount : undefined)
      }
    }
    return rooms
  }

  return {
    agentDmRow,
    channelRow,
    groupDmRow,
    roomRows,
    personRow,
    personalAssistantRow,
    productAssistantRow,
    projectRow,
    projectUnread,
    starredEntry,
    starredRooms,
    unreadIn,
  }
}
