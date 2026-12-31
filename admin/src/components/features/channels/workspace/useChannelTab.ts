import { useEffect, useRef } from 'react'
import { useConversation } from '../../../../facades/threads/conversation'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import type { NavigationStyle } from '../../../../lib/navigation-style'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useAgentDmHasConversations } from './useAgentDmHasConversations'
import {
  CHANNEL_TABS, conversationListStyle, conversationTicketsProjectId, isAgentsTabAvailable, isConversationsColumnShown,
  isConversationsTabAvailable, isConversationTriggersTabAvailable, isConversationTodosTabAvailable,
  currentDmConversation, resolveConversationAgent, type ChannelTab,
} from '../channel-tabs'

// Which section of a conversation is showing, in one place.
//
// The section lives in `?tab=` (docs/navigation/overview.md §1, "Tab hosts"), so a link
// to a channel's Files opens on Files, a refresh keeps it, and Back leaves the
// channel rather than walking its sections.
//
// Most sections are conditional — Agents needs an agent to show, Automations is
// not offered on a one-to-one conversation, and To-dos/Triggers exist only when
// the conversation is with a single agent that has them — so the selected tab
// and the *visible* tab are separate answers. The visible one is derived rather
// than stored, so a channel swap re-decides it from that channel's own facts
// instead of leaving a stale panel behind.

type ChannelTabInput = {
  /** An embedded editor owns its surrounding navigation and shows only its conversation. */
  messagesOnly?: boolean
  activeChannel: ChannelRecord | null | undefined
  boundAgents: AgentRecord[]
  /**
   * Whether this page has room for an agent DM's conversations as a column
   * (`useConversationsColumnFit`); null until it has been measured.
   */
  conversationsColumnFits: boolean | null
  isConversationSurface: boolean
  isOrganizationAdmin: boolean
  isPersonalAssistantConversation: boolean
  /**
   * Where the reader wants an agent DM's conversations. Classic gives the DM
   * its own column or section; Tree gives it neither, since the Channels menu
   * lists them under the agent.
   */
  navigationStyle: NavigationStyle
  // Whether the channel and agent reads have landed. Every conditional section
  // is decided from them, so before they do, "unavailable" only means "not
  // known yet" — and rewriting `?tab=` on that would make a deep link to a
  // conversation's To-dos land on Messages every time.
  participantsSettled: boolean
  personalAssistantAgent: AgentRecord | null
  /**
   * The thread the route names — any thread, General included — so this is
   * not the DM's home; null on the home. Its record decides the sections a
   * conversation has of its own (Tickets, and Triggers for the DM's person).
   */
  threadId: string | null
}

export type ChannelTabState = {
  agentsTabAvailable: boolean
  conversationAgent: AgentRecord | null
  /**
   * In Classic, an agent DM whose conversations stand as a column beside it, on
   * every route, once it holds one; where there is no room,
   * `conversationsTabAvailable` offers the same list as a section instead. In
   * Tree neither is drawn.
   */
  conversationsColumnShown: boolean
  /**
   * In Tree, an agent DM that holds a conversation: they are listed under the
   * agent in the Channels menu, which is what its home points at.
   */
  conversationsInSidebar: boolean
  conversationsTabAvailable: boolean
  /**
   * The project whose ticket work the conversation's Tickets tab lists; null
   * where there is no such tab (`conversationTicketsProjectId`).
   */
  ticketsProjectId: string | null
  triggersTabAvailable: boolean
  /**
   * Triggers by the managers' rule alone (an owner or admin, a dashboard),
   * without the DM person's read-only list. Older native shells can only
   * present this version of the panel.
   */
  managedTriggersTabAvailable: boolean
  setActiveTab: (tab: ChannelTab) => void
  todosTabAvailable: boolean
  visibleActiveTab: ChannelTab
}

export const useChannelTab = ({
  messagesOnly = false,
  activeChannel,
  boundAgents,
  conversationsColumnFits,
  isConversationSurface,
  isOrganizationAdmin,
  isPersonalAssistantConversation,
  navigationStyle,
  participantsSettled,
  personalAssistantAgent,
  threadId,
}: ChannelTabInput): ChannelTabState => {
  const threadRoute = threadId !== null
  const conversationAgent = resolveConversationAgent({
    boundAgents,
    isConversationSurface,
    isPersonalAssistantConversation,
    personalAssistantAgent,
  })
  const agentDm = !messagesOnly && activeChannel?.type === 'dm' && conversationAgent !== null
  // A group DM has no menu row that could carry a tree, so it lists its own.
  const listStyle = conversationListStyle({
    groupDm: activeChannel?.isGroupDm === true,
    navigationStyle,
  })
  const hasConversations = useAgentDmHasConversations({
    agentId: agentDm ? conversationAgent.id : null,
    channelId: agentDm ? activeChannel.id : null,
    navigationStyle: listStyle,
  })
  const conversationsList = {
    agentDm,
    columnFits: conversationsColumnFits,
    hasConversations,
    navigationStyle: listStyle,
  }
  const conversationsTabAvailable = isConversationsTabAvailable(conversationsList)
  // A conversation's own record, read in a DM's conversation other than its
  // General thread: the header reads the same key, so this costs nothing more.
  const conversationRead = !messagesOnly && activeChannel?.type === 'dm' && threadId !== null
    && threadId !== activeChannel.defaultThreadId
  const conversationQuery = useConversation(conversationRead ? threadId : undefined)
  // `keepPreviousData` holds the last conversation's record across a switch; only this one's counts.
  const conversation = participantsSettled && conversationRead && !conversationQuery.isError
    ? currentDmConversation(activeChannel, threadId, conversationAgent, conversationQuery.data)
    : null
  const ticketsProjectId = conversationTicketsProjectId(conversation)
  // Where the list is a tab it is the first one, and the one the DM's home
  // opens on: the home is there to pick a conversation or start one. Inside a
  // conversation the reader came to read it, so it opens on Messages. Every
  // unavailable section degrades to the opening one, as `useTabParam` degrades
  // to its fallback.
  const openingTab: ChannelTab = conversationsTabAvailable && !threadRoute ? 'conversations' : 'messages'
  const [activeTab, setActiveTab] = useTabParam('tab', CHANNEL_TABS, openingTab, { clears: ['files-view'] })
  const agentsTabAvailable = isAgentsTabAvailable({
    boundAgentCount: boundAgents.length,
    conversationAgent,
    isConversationSurface,
    isPersonalAssistantConversation,
    personalAssistantPresenceCount: activeChannel?.personalAssistantPresences?.length ?? 0,
  })
  const todosTabAvailable = !activeChannel?.dashboardId && isConversationTodosTabAvailable(conversationAgent)
  const managedTriggersTabAvailable = Boolean(activeChannel?.dashboardId && conversationAgent)
    || isConversationTriggersTabAvailable({ conversationAgent, isOrganizationAdmin })
  const triggersTabAvailable = managedTriggersTabAvailable || isConversationTriggersTabAvailable({
    conversationAgent,
    isOrganizationAdmin,
    ownDmConversation: conversation !== null,
  })

  // One record maps every conditional section to the fact that makes it
  // reachable, so the strip, the panel, and the fallback below can never
  // disagree about whether a tab exists.
  const tabAvailability: Record<ChannelTab, boolean> = {
    agents: agentsTabAvailable,
    automations: !isConversationSurface,
    conversations: conversationsTabAvailable,
    files: true,
    messages: true,
    tickets: ticketsProjectId !== null,
    triggers: triggersTabAvailable,
    'to-dos': todosTabAvailable,
  }
  const selectedTabAvailable = tabAvailability[activeTab]
  // The page's width, and in an agent DM whether it holds a conversation, are
  // facts a section can wait on: before they are known a Conversations tab is
  // "not known yet", not "gone".
  const settled = !messagesOnly && participantsSettled
    && conversationsColumnFits !== null
    && (!agentDm || hasConversations !== null)
    // A conversation's own sections are not known until its record is.
    && (!conversationRead || conversationQuery.data?.id === threadId || conversationQuery.isError)
  // Hold the selection through the loading window rather than falling back to
  // Messages; the panels render nothing until their agent resolves, so the
  // cost is an empty pane for a beat instead of a lost deep link.
  const visibleActiveTab: ChannelTab =
    selectedTabAvailable || !settled ? activeTab : openingTab

  // A channel whose last agent left keeps `?tab=agents` in the address bar
  // otherwise, and the URL would then describe a tab nobody can see. The
  // writer is re-created every render (it closes over the router's current
  // search params), so it is read through a ref: the facts below are what the
  // reset actually depends on.
  const setActiveTabRef = useRef(setActiveTab)
  setActiveTabRef.current = setActiveTab
  // A retained layer can lose a permission while another screen owns the URL.
  const covered = useOverlayLayerCovered()
  useEffect(() => {
    if (!covered && settled && !selectedTabAvailable) setActiveTabRef.current(openingTab)
  }, [
    activeTab,
    covered,
    openingTab,
    settled,
    selectedTabAvailable,
    agentsTabAvailable,
    conversationsTabAvailable,
    isConversationSurface,
    ticketsProjectId,
    triggersTabAvailable,
    todosTabAvailable,
  ])

  return {
    agentsTabAvailable,
    conversationAgent,
    conversationsColumnShown: isConversationsColumnShown(conversationsList),
    conversationsInSidebar: listStyle === 'tree' && agentDm && hasConversations === true,
    conversationsTabAvailable,
    ticketsProjectId,
    triggersTabAvailable,
    managedTriggersTabAvailable,
    setActiveTab,
    todosTabAvailable,
    visibleActiveTab: messagesOnly ? 'messages' : visibleActiveTab,
  }
}
