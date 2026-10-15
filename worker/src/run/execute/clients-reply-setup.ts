import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS, CLIENTS_AFFILIATION_CONFIRM_TOOL_ID,
  CLIENTS_AFFILIATION_CREATE_TOOL_ID, CLIENTS_AFFILIATION_PREPARE_TOOL_ID,
  CLIENTS_IDENTITY_ASSIGN_TOOL_ID, CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID,
  CLIENTS_IDENTITY_LOOKUP_TOOL_ID, CLIENTS_TEXT_TOOL_ID, CLIENTS_TOOL_IDS, TOOL_CATALOG_NAME } from '@nessie/runtime'
import { CLIENTS_REPLY_PURPOSE, type ToolCategoryId } from '@nessie/schemas'
import { agentHasClientChannel } from '@nessie/team-admin'

import { executorToolTimeouts } from '../executor-command-timing.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolset } from '../mcp-toolset.js'
import { summarizeToolInput } from '../tool-util.js'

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
  if (toolName === CLIENTS_TEXT_TOOL_ID || toolName === CLIENTS_IDENTITY_ASSIGN_TOOL_ID
    || toolName === CLIENTS_IDENTITY_CRM_SEARCH_TOOL_ID || toolName === CLIENTS_IDENTITY_LOOKUP_TOOL_ID
    || toolName === CLIENTS_AFFILIATION_PREPARE_TOOL_ID || toolName === CLIENTS_AFFILIATION_CREATE_TOOL_ID
    || toolName === CLIENTS_AFFILIATION_CONFIRM_TOOL_ID) return false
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

export const isClientsReplyRun = (actorContext: { actionContext: { purpose?: string | null } }): boolean =>
  actorContext.actionContext.purpose === CLIENTS_REPLY_PURPOSE

/** Why `authorizeToolExecution` refuses a tool on a `clients.reply` run, or null. */
export const clientsReplyRunRefusal = (
  toolName: string,
  actorContext: { actionContext: { purpose?: string | null } },
): string | null => isClientsReplyRun(actorContext) && !clientsReplyRunHolds(toolName)
  ? CLIENTS_REPLY_RUN_REFUSAL
  : null

/**
 * Whether the agent was added to a connected Clients channel. One count;
 * without one the four Clients tools never enter its catalog.
 */
export const agentHoldsClientsChannel = (
  prisma: PrismaClient,
  input: { organizationId: string; agentId: string },
): Promise<boolean> => agentHasClientChannel(prisma, input)

const refused = async (_name: string, args: Record<string, unknown>) => ({
  inputSummary: summarizeToolInput(args), output: CLIENTS_REPLY_RUN_REFUSAL, success: false,
})

const confinedMcpToolset = (): McpToolset => ({
  dispatch: refused,
  entries: [],
  managedResearchToolNames: new Set(),
  timeoutErrorFor: () => null,
})

const confinedExecutorToolset = (): ExecutorToolset => ({
  codingSessions: null,
  descriptors: [],
  dispatch: refused,
  handledNames: new Set(),
  machines: [],
  mcpCatalog: async () => ({ failure: { inputSummary: '', output: CLIENTS_REPLY_RUN_REFUSAL, success: false } }),
  finishCatalogRead: async () => undefined,
  ...executorToolTimeouts(() => undefined),
})

/**
 * The run's connector and machine toolsets. A customer's wake is never built
 * either — no connector is listed and no machine is bound for it — and holds
 * two empty toolsets whose dispatch refuses; every other run builds both.
 */
export const runForeignToolsets = async (
  clientsReply: boolean,
  build: { mcp: () => Promise<McpToolset>; executor: () => Promise<ExecutorToolset> },
): Promise<{ mcpToolset: McpToolset; executorToolset: ExecutorToolset }> => {
  if (clientsReply) return { mcpToolset: confinedMcpToolset(), executorToolset: confinedExecutorToolset() }
  const [mcpToolset, executorToolset] = await Promise.all([build.mcp(), build.executor()])
  return { mcpToolset, executorToolset }
}
