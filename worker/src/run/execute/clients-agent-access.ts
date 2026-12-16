import type { PrismaClient } from '@prisma/client'
import {
  CLIENTS_ASK_TOOL_ID, CLIENTS_HANDOVER_TOOL_ID, CLIENTS_LIST_TOOL_ID, CLIENTS_REPLY_TOOL_ID,
  CLIENTS_TASKS_READ_TOOL_ID, CLIENTS_TEXT_TOOL_ID,
} from '@nessie/runtime'
import {
  SUPPORT_INTAKE, CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_CRM_READ_TOOL_ID, CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID, CLIENTS_OUTCOMES_READ_TOOL_ID,
  CLIENTS_OUTREACH_READ_TOOL_ID, CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_REQUEST_TOOL_ID, internalEventByPurpose,
  type CommsAgentMode, type InternalEventDefinition,
} from '@nessie/schemas'
import { listAgentClientChannels } from '@nessie/team-admin'

/*
 * What an agent may do in Clients on this run (docs/standards/clients-meta-channels.md
 * → "Agents", Reading and writing). An agent's Clients access is its channel rows: any
 * row lets it read, a row in any role but `read` lets it write. A run woken by
 * a customer's message (a `clients.reply` wake, a website chat) or by an
 * untrusted event reads nothing of Clients beyond the conversation it serves:
 * reading other customers' data in a stranger's run is the boundary.
 *
 * Run setup decides the catalogue with this predicate, and every read tool
 * asks it again on the call (`clientsReadRefusal`); each call still resolves
 * the rows and their grantors afresh (`agentClientChannels`).
 */

export type AgentClientsAccess = 'none' | 'read' | 'write'

export type AgentClientsAccessRun = {
  /** The roles of the agent's rows on connected Clients channels in the run's team. */
  channelModes: readonly CommsAgentMode[]
  /** A customer's wake, website chats included. */
  clientsReply?: boolean
  /** The event whose wake this run is; null or absent for any other run. */
  internalEvent?: InternalEventDefinition | null
}

/** The one predicate: `none`, `read` or `write`. */
export const resolveAgentClientsAccess = (run: AgentClientsAccessRun): AgentClientsAccess => {
  if (run.clientsReply || run.internalEvent?.trust === 'untrusted') return 'none'
  if (run.channelModes.length === 0) return 'none'
  return run.channelModes.some((mode) => mode !== 'read') ? 'write' : 'read'
}

/** The roles the predicate reads: one query over the agent's connected channels in the run's team. */
export const loadAgentClientsChannelModes = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; agentId: string },
): Promise<CommsAgentMode[]> => (await listAgentClientChannels(prisma, input)).map((channel) => channel.mode)

/**
 * The reads an agent on a Clients channel holds in attended and scheduled runs
 * alike: `safe`, no live person, withheld only when the access is `none`.
 * `clients_crm_read` keeps its explicit grant, and a live person keeps it for
 * an agent with no channel (the Personal Assistant's own home).
 */
export const CLIENTS_READ_TOOL_IDS: readonly string[] = [
  CLIENTS_LIST_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID, CLIENTS_OUTREACH_READ_TOOL_ID, CLIENTS_CRM_READ_TOOL_ID,
  CLIENTS_TASKS_READ_TOOL_ID, CLIENTS_OUTCOMES_READ_TOOL_ID,
]

/** What a `read` role is never offered: every write on a channel. The authority function refuses each anyway. */
export const CLIENTS_CHANNEL_WRITE_TOOL_IDS: readonly string[] = [
  SUPPORT_INTAKE, CLIENTS_REPLY_TOOL_ID, CLIENTS_HANDOVER_TOOL_ID, CLIENTS_TEXT_TOOL_ID, CLIENTS_ASK_TOOL_ID,
  CLIENTS_SERVICE_REQUEST_TOOL_ID, CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_MESSAGE_PREPARE_TOOL_ID,
  CLIENTS_MESSAGE_REVISE_TOOL_ID,
]

/** The Clients tools this run withholds by its access, given the facts run setup already holds. */
export const clientsAccessWithheldToolIds = (input: {
  access: AgentClientsAccess
  liveRequester: boolean
  confined: boolean
}): string[] => {
  if (input.access === 'read') return [...CLIENTS_CHANNEL_WRITE_TOOL_IDS]
  if (input.access === 'write') return []
  // A live person keeps their record read for an agent with no channel; a confined run never does.
  return CLIENTS_READ_TOOL_IDS.filter((id) => id !== CLIENTS_CRM_READ_TOOL_ID || input.confined || !input.liveRequester)
}

export const CLIENTS_READ_CONFINED_REFUSAL = 'This run was woken by a customer or an outside event, so it cannot '
  + 'read other Clients conversations, the Outbox, Outreach, records or next steps.'

/** Why a Clients read refuses on this run's call, or null: the same rule as the catalogue, asked again. */
export const clientsReadRefusal = (actorContext: { actionContext: { purpose?: string | null } }): string | null => {
  const purpose = actorContext.actionContext.purpose
  if (purpose === CLIENTS_REPLY_PURPOSE) return CLIENTS_READ_CONFINED_REFUSAL
  return internalEventByPurpose(purpose)?.trust === 'untrusted' ? CLIENTS_READ_CONFINED_REFUSAL : null
}
