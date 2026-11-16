import type { PrismaClient } from '@prisma/client'
import { clientsWritersEnabled } from '@nessie/config'
import { BUILTIN_TOOL_DEFINITIONS, CLIENTS_AFFILIATION_CONFIRM_TOOL_ID,
  CLIENTS_AFFILIATION_CREATE_TOOL_ID, CLIENTS_AFFILIATION_PREPARE_TOOL_ID, CLIENTS_HANDOVER_TOOL_ID,
  CLIENTS_IDENTITY_ASSIGN_TOOL_ID, CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID, CLIENTS_IDENTITY_LOOKUP_TOOL_ID,
  CLIENTS_READ_TOOL_ID, CLIENTS_REPLY_TOOL_ID, CLIENTS_TEXT_TOOL_ID, CLIENTS_TOOL_IDS,
  TOOL_CATALOG_NAME } from '@nessie/runtime'
import { CLIENTS_CRM_SUGGESTIONS_TOOL_ID, CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID,
  CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID } from '@nessie/runtime'
import { CLIENTS_BATCH_PROPOSE_TOOL_ID, CLIENTS_REPLY_PURPOSE, CLIENTS_TEMPLATE_LIST_TOOL_ID,
  CLIENTS_MESSAGE_PREPARE_TOOL_ID, CLIENTS_MESSAGE_REVISE_TOOL_ID, CLIENTS_OUTBOX_READ_TOOL_ID,
  CLIENTS_CRM_WATCH_TOOL_ID, CLIENTS_OUTREACH_MANAGE_TOOL_ID,
  CLIENTS_TEMPLATE_MANAGE_TOOL_ID, CLIENTS_CRM_PROFILE_READ_TOOL_ID, CLIENTS_CRM_PROFILE_WRITE_TOOL_ID,
  CLIENTS_CRM_READ_TOOL_ID, CLIENTS_CRM_RECORD_WRITE_TOOL_ID, CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID,
  CLIENTS_SERVICE_REQUEST_TOOL_ID, CLIENTS_SERVICES_TOOL_ID, CLIENTS_RECORD_TOOL_ID,
  type ToolCategoryId } from '@nessie/schemas'
import { agentHasClientChannel } from '@nessie/team-admin'

import { websiteChatOffersServices } from '../../control/clients-service-offer.js'

import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import { CLIENTS_READ_TOOL_IDS } from './clients-agent-access.js'
import { confinedRunToolsets } from './confined-run-toolsets.js'

/*
 * What a run woken by a customer may hold
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §1 rule 5, §6 "Run
 * setup"). A stranger's message never reaches a tool that acts on a machine, a
 * mailbox, a browser, an app or another conversation: the run holds the
 * Clients tools, `tool_catalog`, and the knowledge tools that only read —
 * nothing else, whatever the agent's policy grants. One constant and one
 * predicate decide it for every toolset the run assembles: the builtins it is
 * offered, the connector and machine toolsets it is never built, and the
 * per-call refusal in `authorizeToolExecution`.
 */

/** The categories a customer's wake may hold, and whether an effectful tool of one is allowed. */
export const CLIENTS_REPLY_RUN_TOOL_CATEGORIES: Readonly<Partial<Record<ToolCategoryId, 'all' | 'safe_only'>>> = {
  clients: 'all',
  knowledge: 'safe_only',
}

const DEFINITIONS = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

/**
 * The one predicate: whether a `clients.reply` run may hold a tool of this
 * name. A name that is not a builtin — a connector tool, a machine's tool, a
 * local program — is never held.
 */
export const clientsReplyRunHolds = (toolName: string): boolean => {
  if (toolName === TOOL_CATALOG_NAME || toolName === 'system_tool_feedback') return true
  // Texting someone first acts on another conversation: a customer's message never reaches it.
  if (toolName === CLIENTS_CRM_WATCH_TOOL_ID || toolName === CLIENTS_OUTREACH_MANAGE_TOOL_ID
    || toolName === CLIENTS_TEMPLATE_MANAGE_TOOL_ID || toolName === CLIENTS_CRM_PROFILE_READ_TOOL_ID
    || toolName === CLIENTS_CRM_PROFILE_WRITE_TOOL_ID
    || toolName === CLIENTS_CRM_READ_TOOL_ID || toolName === CLIENTS_CRM_RECORD_WRITE_TOOL_ID
    || toolName === CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID
    || toolName === 'clients_tasks' || toolName === CLIENTS_TEXT_TOOL_ID || toolName === CLIENTS_IDENTITY_ASSIGN_TOOL_ID
    || toolName === CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID || toolName === CLIENTS_IDENTITY_LOOKUP_TOOL_ID
    || toolName === CLIENTS_AFFILIATION_PREPARE_TOOL_ID || toolName === CLIENTS_AFFILIATION_CREATE_TOOL_ID
    || toolName === CLIENTS_AFFILIATION_CONFIRM_TOOL_ID
    || toolName === CLIENTS_CRM_SUGGESTIONS_TOOL_ID
    || toolName === CLIENTS_CRM_SUGGESTION_DECIDE_TOOL_ID
    || toolName === CLIENTS_CRM_SUGGESTION_CONFIRM_TOOL_ID
    // Messaging many other people is a person's ask, never a customer's; so is preparing messages for them.
    || toolName === CLIENTS_BATCH_PROPOSE_TOOL_ID || toolName === CLIENTS_TEMPLATE_LIST_TOOL_ID
    || toolName === CLIENTS_MESSAGE_PREPARE_TOOL_ID || toolName === CLIENTS_MESSAGE_REVISE_TOOL_ID
    || toolName === CLIENTS_OUTBOX_READ_TOOL_ID
    // Other customers' conversations, the Outbox, Outreach, next steps and outcomes are never read in a
    // stranger's run (docs/standards/clients-records.md); `clients_record` itself is held, as a `clients` builtin.
    || CLIENTS_READ_TOOL_IDS.includes(toolName)) return false
  const tool = DEFINITIONS.get(toolName)
  if (!tool) return false
  const rule = CLIENTS_REPLY_RUN_TOOL_CATEGORIES[tool.category]
  return rule === 'all' || (rule === 'safe_only' && tool.safe)
}

/** Every builtin a customer's wake is not offered. */
export const CLIENTS_REPLY_WITHHELD_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS.filter((tool) => !clientsReplyRunHolds(tool.id)).map((tool) => tool.id),
)

/** The Clients tools, withheld from an agent that holds no channel. */
export const CLIENTS_TOOL_ID_SET: ReadonlySet<string> = new Set(CLIENTS_TOOL_IDS)

export const CLIENTS_REPLY_RUN_REFUSAL = 'A customer\'s message woke this run, so it holds only the Clients '
  + 'tools and knowledge reads: it cannot use this tool.'

/*
 * A website visitor's wake is narrower still
 * (docs/plans/2026-10-16-website-chat/api.md → "The public-run boundary"): a
 * stranger on the internet woke it, so instead of weighing what the agent could
 * reveal, the channel decides what the run may touch. It reads and answers its
 * own conversation, hands it over, and reads the folders the channel names —
 * whatever the agent's own policy grants or a project lends. Not the other
 * conversations `clients_list` would show, not memory, not the team's other
 * documents, no connector, machine, browser, mailbox or CRM. The knowledge
 * reads are fenced to the folders by `RunContext.websiteChatAnswerSpaceIds`.
 */
export const WEBSITE_CHAT_RUN_TOOL_IDS: ReadonlySet<string> = new Set([
  CLIENTS_READ_TOOL_ID, CLIENTS_REPLY_TOOL_ID, CLIENTS_HANDOVER_TOOL_ID, 'kb_search', 'kb_page_read', 'kb_list',
  CLIENTS_SERVICES_TOOL_ID, CLIENTS_SERVICE_REQUEST_TOOL_ID,
  // The closed form (docs/standards/clients-records.md): it writes only to this conversation, and
  // `stage` and `follow_up` are refused for a visitor, who has no client record.
  CLIENTS_RECORD_TOOL_ID,
])

/*
 * The two customer-service tools (docs/standards/clients-services.md → "The
 * customer run") are a visitor's only when the widget's channel offers a
 * service that keys on nobody (`websiteChatOffersServices`): otherwise they are
 * withheld, so the visitor's wake holds the other seven. Holding them reaches nothing
 * else — a request only proposes, and `clients_service_request` refuses a
 * service keyed on the sender on a website chat whatever was offered.
 */
export const WEBSITE_CHAT_SERVICE_TOOL_IDS: ReadonlySet<string> = new Set([
  CLIENTS_SERVICES_TOOL_ID, CLIENTS_SERVICE_REQUEST_TOOL_ID,
])

export { websiteChatOffersServices }

/** Whether a website visitor's wake may hold a tool of this name: `WEBSITE_CHAT_RUN_TOOL_IDS` and the catalogue. */
export const websiteChatRunHolds = (toolName: string): boolean =>
  toolName === TOOL_CATALOG_NAME || WEBSITE_CHAT_RUN_TOOL_IDS.has(toolName)

/** Every builtin a website visitor's wake is not offered. */
export const WEBSITE_CHAT_WITHHELD_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS.filter((tool) => !websiteChatRunHolds(tool.id)).map((tool) => tool.id),
)

export const WEBSITE_CHAT_RUN_REFUSAL = 'A website visitor\'s message woke this run, so it holds only the tools '
  + 'that read and answer this conversation and the folders this chat answers from: it cannot use this tool.'

/**
 * The customer-run tools held back until the writers release (`NESSIE_CLIENTS_WRITERS`,
 * docs/deployment/configuration.md): `clients_record` writes alerts, approvals and timed returns
 * the previous build cannot read. Read at call time, so run setup and the per-call gate agree.
 */
export const clientsReplyHeldBackToolIds = (): readonly string[] =>
  clientsWritersEnabled() ? [] : [CLIENTS_RECORD_TOOL_ID]

export const isClientsReplyRun = (actorContext: { actionContext: { purpose?: string | null } }): boolean =>
  actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE

/**
 * Why `authorizeToolExecution` refuses a tool on a `clients.reply` run, or
 * null. `websiteChat` says the run is a website visitor's wake — its context
 * holds the channel's folders — which narrows it to `WEBSITE_CHAT_RUN_TOOL_IDS`.
 */
export const clientsReplyRunRefusal = (
  toolName: string,
  actorContext: { actionContext: { purpose?: string | null } },
  websiteChat = false,
): string | null => {
  if (!isClientsReplyRun(actorContext)) return null
  if (clientsReplyHeldBackToolIds().includes(toolName)) {
    return websiteChat ? WEBSITE_CHAT_RUN_REFUSAL : CLIENTS_REPLY_RUN_REFUSAL
  }
  if (websiteChat) return websiteChatRunHolds(toolName) ? null : WEBSITE_CHAT_RUN_REFUSAL
  return clientsReplyRunHolds(toolName) ? null : CLIENTS_REPLY_RUN_REFUSAL
}

/**
 * Whether the agent was added to a connected Clients channel. One count; run
 * setup reads the rows' roles instead (`loadAgentClientsChannelModes`).
 */
export const agentHoldsClientsChannel = (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; agentId: string },
): Promise<boolean> => agentHasClientChannel(prisma, input)

/**
 * The run's connector and machine toolsets. A customer's wake is never built
 * either — no connector is listed and no machine is bound for it — and holds
 * two empty toolsets whose dispatch refuses; every other run builds both.
 */
export const runForeignToolsets = async (
  clientsReply: boolean,
  build: { mcp: () => Promise<McpToolset>; executor: () => Promise<ExecutorToolset> },
): Promise<{ mcpToolset: McpToolset; executorToolset: ExecutorToolset }> => {
  if (clientsReply) return confinedRunToolsets(CLIENTS_REPLY_RUN_REFUSAL)
  const [mcpToolset, executorToolset] = await Promise.all([build.mcp(), build.executor()])
  return { mcpToolset, executorToolset }
}
