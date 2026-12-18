import type { AgentRecord, ChannelRecord } from '../../../lib/api-client'
import type { NavigationStyle } from '../../../lib/navigation-style'
import { holdsTriggers } from '../triggers/trigger-holders'

/**
 * Which sections a conversation offers, and when.
 *
 * The array is what `useTabParam` validates `?tab=` against; the type is
 * derived from it so a new section cannot be added to one and forgotten in the
 * other. The predicates below decide availability, and each one drives both
 * the tab button and the fallback to Messages, so a tab can never be selected
 * without a panel behind it.
 */

// The conversation's sections, in the order the strip lists them. The array is
// what `useTabParam` validates `?tab=` against; the type is derived from it so
// a new section cannot be added to one and forgotten in the other.
export const CHANNEL_TABS = [
  'conversations',
  'messages',
  'tickets',
  'files',
  'to-dos',
  'triggers',
  'automations',
  'agents',
] as const

export type ChannelTab = (typeof CHANNEL_TABS)[number]

/**
 * A section a conversation had before the agent's own page held everything it
 * showed. `useTabParam` reads a value it does not know as the section the
 * conversation opens on, so an old `?tab=agent` link opens the conversation
 * without a redirect. Listed so the promise is written down and tested.
 */
export const RETIRED_CHANNEL_TABS = ['agent'] as const

// The Agents *list* only exists where a room has several agents to choose
// between: any ordinary channel, or a group conversation carrying more than
// one. Talking to a single agent is not a list — that conversation has the
// agent's own page one press away in its header (see
// `resolveConversationAgent` below), so a DM never renders a roster of one
// with a "create an agent" card beside it.
//
// One predicate drives both the tab button and the fallback to Messages, so a
// tab can never be selected without a panel behind it.
export const isAgentsTabAvailable = (input: {
  boundAgentCount: number
  conversationAgent: AgentRecord | null
  personalAssistantPresenceCount?: number
  isConversationSurface: boolean
  isPersonalAssistantConversation: boolean
}): boolean => {
  // A conversation with one subject has no roster. The Personal Assistant DM
  // is that case by definition, even in the moment before its agent record
  // has loaded, so it never flashes a roster first.
  if (input.conversationAgent || input.isPersonalAssistantConversation) return false
  return (
    !input.isConversationSurface ||
    input.boundAgentCount + (input.personalAssistantPresenceCount ?? 0) > 0
  )
}

// Messaging one agent directly is the place a person asks "what is it working
// on?" and "what does it do on its own?", so the agent's own To-dos and
// Triggers panels get a doorway here rather than only on `/admin/agents/:id`. Both
// are the *same* components that page renders, parameterised by this agent —
// never a second implementation (Rule zero, check 4). Who the agent is, what
// it may use and how it is set up stay on that page, which the conversation's
// header opens (`agentPageHeaderActions`).
//
// It resolves only when the conversation is with exactly one agent: a group DM
// carrying two agents has no single subject, and neither panel takes a set.
export const resolveConversationAgent = (input: {
  boundAgents: AgentRecord[]
  isConversationSurface: boolean
  personalAssistantAgent: AgentRecord | null
  isPersonalAssistantConversation: boolean
}): AgentRecord | null => {
  if (!input.isConversationSurface) return null
  if (input.isPersonalAssistantConversation) {
    const personal = input.personalAssistantAgent
    // The PA can also appear in the roster. Only a second distinct agent
    // makes it ambiguous which agent's sections the conversation would show.
    return personal && input.boundAgents.every(agent => agent.id === personal.id) ? personal : null
  }
  return input.boundAgents.length === 1 ? input.boundAgents[0] ?? null : null
}

// Each tab is offered only where it can answer something. To-dos follows the
// agent's own `todosEnabled` switch — the panel's "To-dos are off" card is the
// right answer on the agent's configuration page and pure noise as a whole tab
// in a chat. Triggers follows `GET /api/v1/workflows/agents/:id/triggers`, which is
// organisation-management and answers for the agents that hold triggers (`holdsTriggers`):
// an ordinary agent, and the Personal Assistant. For anyone else, or a built-in
// agent that holds none, the tab could render nothing but a refusal.
export const isConversationTodosTabAvailable = (
  conversationAgent: AgentRecord | null,
): boolean => Boolean(conversationAgent?.todosEnabled)

//
// The person of a one-person agent DM also has the tab in any conversation of
// it but General (`ownDmConversation`), whatever the agent: an ordinary one,
// the Personal Assistant or another built-in. There it lists what reports
// here and the triggers they set up, which the server answers for the DM's
// person (`ownDirectRoomTriggerHolder`; the Personal Assistant's own arm)
// (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). A
// one-off or a manual trigger gives the conversation no source, yet the
// server lets them read it, so a source is not required.
export const isConversationTriggersTabAvailable = (input: {
  conversationAgent: AgentRecord | null
  isOrganizationAdmin: boolean
  ownDmConversation?: boolean
}): boolean =>
  input.conversationAgent !== null
  && (input.ownDmConversation === true || (input.isOrganizationAdmin && holdsTriggers(input.conversationAgent)))

/** The facts a conversation's sections are decided from, off its record. */
export type SectionConversation = {
  isGeneral: boolean
  source: { kind: string; projectId?: string | undefined } | null
}

/** A cached thread, or a thread linked under another room, cannot grant that room a section or a move. */
export const currentDmConversation = <T extends {
  id: string; channel: { id: string }; agentId: string; isGeneral: boolean
}>(
  channel: Pick<ChannelRecord, 'id' | 'type' | 'isGroupDm' | 'defaultThreadId'> | null | undefined,
  threadId: string | null, agent: Pick<AgentRecord, 'id'> | null, record: T | undefined,
): T | null => {
  if (!channel || !record || !agent || threadId === channel.defaultThreadId || record.id !== threadId
    || record.channel.id !== channel.id || record.agentId !== agent.id) return null
  return isOwnDmConversation({
    agentDm: channel.type === 'dm', conversation: record, groupDm: channel.isGroupDm === true,
  }) ? record : null
}

/** Older pickers have a manager-only Triggers panel and no Tickets handoff. */
export const nativeConversationChoices = (tabs: {
  ticketsProjectId: string | null; triggersTabAvailable: boolean; managedTriggersTabAvailable: boolean
}, expanded: boolean) => ({
  showTicketsTab: expanded && tabs.ticketsProjectId !== null,
  showTriggersTab: expanded ? tabs.triggersTabAvailable : tabs.managedTriggersTabAvailable,
})

/**
 * A conversation of a one-person agent DM other than its General thread, the
 * Personal Assistant's and a built-in agent's included: its person reads what
 * reports there, and their own triggers, on the Triggers tab.
 */
export const isOwnDmConversation = (input: {
  agentDm: boolean
  conversation: Pick<SectionConversation, 'isGeneral'> | null
  groupDm: boolean
}): boolean =>
  input.agentDm && !input.groupDm && input.conversation !== null && !input.conversation.isGeneral

/**
 * The project whose ticket work a conversation's Tickets tab lists: a
 * conversation a project reports into, when the reader may open that project
 * (the record names it only then). Null everywhere else, and no tab.
 */
export const conversationTicketsProjectId = (conversation: SectionConversation | null): string | null =>
  conversation && !conversation.isGeneral && conversation.source?.kind === 'project'
    ? conversation.source.projectId ?? null
    : null

// Whether the reads every section above is decided from have landed. Until
// they have, "unavailable" only means "not known yet", so `useChannelTab` holds
// `?tab=` instead of rewriting a deep link — or a reload — to Messages. Each
// read is the only source of some conversation's agent: the ordinary list for
// an agent a person made, the system tier (`scope=all`) for a global agent's
// home DM, which `GET /api/v1/agents` omits, and the Personal Assistant's own read
// for its DM. Leaving the system tier out reset a Designer DM's `?tab=` to
// Messages on every reload.
export const areConversationParticipantsSettled = (input: {
  agentsPending: boolean
  channelsPending: boolean
  isPersonalAssistantConversation: boolean
  personalAssistantPending: boolean
  systemAgentsPending: boolean
}): boolean =>
  !input.channelsPending
  && !input.agentsPending
  && !input.systemAgentsPending
  && !(input.isPersonalAssistantConversation && input.personalAssistantPending)

// In Classic an agent DM lists its conversations beside the one on screen when
// the page has room for a column (`useConversationsColumnFit`). Where it has
// not — a phone, a tablet held upright, a narrowed window — the same list is
// the DM's first section, on its home and inside every conversation alike:
// narrowing the window must never take the list away. Neither is drawn before
// the DM holds a conversation (`useAgentDmHasConversations`): an empty list is
// not a section.
//
// In Tree the page has neither: the conversations are the agent's rows in the
// Channels menu, and drawing them here as well would be the same list twice.
//
// `columnFits` and `hasConversations` are null until known, and "not known"
// is not "no": the tab is decided only once both have an answer.
type ConversationsListInput = {
  agentDm: boolean
  columnFits: boolean | null
  hasConversations: boolean | null
  navigationStyle: NavigationStyle
}

export const isConversationsTabAvailable = (input: ConversationsListInput): boolean =>
  input.navigationStyle === 'classic'
  && input.agentDm
  && input.columnFits === false
  && input.hasConversations === true

/**
 * The style that decides where a DM's conversations are listed. A group DM
 * (people with one agent) is left out of the agent DMs, so its menu row has no
 * tree to hold them: it keeps its column or section in either style, the way a
 * product assistant keeps its tree in Classic.
 */
export const conversationListStyle = (input: {
  groupDm: boolean
  navigationStyle: NavigationStyle
}): NavigationStyle => (input.groupDm ? 'classic' : input.navigationStyle)

/** The column, where the page has room for it: the tab's counterpart. */
export const isConversationsColumnShown = (input: ConversationsListInput): boolean =>
  input.navigationStyle === 'classic'
  && input.agentDm
  && input.columnFits === true
  && input.hasConversations === true
