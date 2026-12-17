import type { AgentRecord } from '../../../lib/api-client'
import { holdsTriggers } from '../triggers/trigger-holders'

/** Where an agent's Triggers list is read: the agent's page, a conversation, a dashboard. */
export type TriggerPlace = { channelId?: string; dashboardId?: string; ownConversation?: boolean; threadId?: string }

/**
 * Who reads an agent's triggers here, and how: an owner or admin manages them;
 * the Personal Assistant's person, their own on it; the person of a DM with
 * the agent reads the ones they set up there without managing them, in a
 * conversation of that DM and on the agent's own page, where the server
 * answers whether they have such a DM. Null where nothing is read: a
 * dashboard lists its own schedules, a room is not a DM of theirs, and an
 * owner or admin in their own DM with a built-in agent that holds no
 * triggers (`holdsTriggers`) reads only what reports there.
 */
export const triggerReaderOf = (
  agent: Pick<AgentRecord, 'agentKind' | 'systemManaged'>, isOrganizationAdmin: boolean, place: TriggerPlace,
): 'manager' | 'personal' | 'dmPerson' | null => {
  if (place.dashboardId) return null
  if (isOrganizationAdmin) return holdsTriggers(agent) || !place.ownConversation ? 'manager' : null
  if (agent.agentKind === 'personal_assistant') return 'personal'
  return place.ownConversation || (!place.channelId && !place.threadId) ? 'dmPerson' : null
}

/**
 * Whether the panel reads what else reports into its conversation: in a
 * conversation of the reader's own agent DM (`isOwnDmConversation`), for an
 * owner or admin as for anyone, the Personal Assistant's and a built-in
 * agent's included. The server answers it for the DM's person alone.
 */
export const readsConversationSources = (place: TriggerPlace): boolean =>
  place.ownConversation === true && !place.dashboardId

/**
 * Which of the panel's other reads run here. Each answer decides its read's
 * fetch, whether the panel waits for it, and whether its rows are drawn: a
 * disabled query still holds what an earlier screen cached (an admin's agent
 * page, say), which must never show in a conversation.
 */
export type TriggerPanelReads = { conversationSources: boolean; emailSources: boolean; managedSources: boolean }

export const triggerPanelReads = (
  agent: Pick<AgentRecord, 'agentKind'>,
  reader: ReturnType<typeof triggerReaderOf>,
  place: TriggerPlace,
): TriggerPanelReads => ({
  conversationSources: readsConversationSources(place),
  // The Clients email rows are the agent's, not any one conversation's.
  emailSources: reader === 'manager' && !place.threadId && agent.agentKind !== 'personal_assistant',
  managedSources: !place.dashboardId && !place.channelId && !place.threadId,
})

/** A read's rows where it runs, and none where it does not, whatever its cache holds. */
export const rowsOfRead = <T>(runs: boolean, query: { data?: readonly T[] | undefined }): readonly T[] =>
  runs ? query.data ?? [] : []
