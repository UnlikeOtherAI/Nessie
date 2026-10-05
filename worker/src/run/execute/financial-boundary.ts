import type { PrismaClient } from '@prisma/client'
import { mcpToolDescriptorAnnotationsFromMetadata } from '@nessie/mcp-manage'
import { BUILTIN_TOOL_DEFINITIONS, TOOL_CATALOG_NAME, type BuiltinToolDefinition } from '@nessie/runtime'
import {
  stricterFinancialBoundary,
  type BoundaryNoticeReason,
  type FinancialBoundary,
  type ToolCategoryId,
} from '@nessie/schemas'

import { executorToolTimeouts } from '../executor-command-timing.js'
import type { ExecutorToolset } from '../executor-toolset.js'
import type { McpToolEntry } from '../mcp-toolset.js'
import { summarizeToolInput } from '../tool-util.js'

/*
 * The drafts-only boundary at tool dispatch
 * (docs/standards/financial-boundary.md → "Layer 2 — tool dispatch").
 *
 * A drafts-only run prepares; it never approves, pays, buys, files or sends
 * money. Whether a call is inside that is decided here from structure alone —
 * a builtin's declared category and `moneyEffect`, an HTTP method, a
 * connector tool's stored descriptor — never from what the model or a person
 * wrote. `authorizeToolExecution` asks before the grant gate, policy rules,
 * standing consent and approval creation, on every call including a resumed
 * one, so none of those can lift it.
 */

/**
 * Every tool category, decided. A drafts-only run holds the builtins of the
 * `allowed` ones; `satisfies` makes a category added to `TOOL_CATEGORIES`
 * fail to compile until someone decides it here, and a category missing at
 * run time reads as refused.
 */
export const DRAFTS_ONLY_CATEGORY_DECISIONS = {
  conversation: 'allowed',
  channels: 'allowed',
  knowledge: 'allowed',
  files: 'allowed',
  spreadsheets: 'allowed',
  web: 'allowed',
  browser: 'allowed',
  'email-calendar': 'allowed',
  'agent-mailbox': 'allowed',
  clients: 'allowed',
  social: 'allowed',
  calls: 'allowed',
  scheduling: 'allowed',
  todos: 'allowed',
  projects: 'allowed',
  agents: 'allowed',
  apps: 'allowed',
  dashboards: 'allowed',
  team: 'allowed',
  executors: 'refused',
  workflows: 'refused',
} as const satisfies Record<ToolCategoryId, 'allowed' | 'refused'>

const DEFINITIONS: ReadonlyMap<string, BuiltinToolDefinition> = new Map(
  BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]),
)

/** Whether a drafts-only run may hold a builtin: an allowed category, and no money committed. */
export const draftsOnlyHoldsBuiltin = (tool: Pick<BuiltinToolDefinition, 'category' | 'moneyEffect'>): boolean =>
  DRAFTS_ONLY_CATEGORY_DECISIONS[tool.category] === 'allowed' && tool.moneyEffect !== 'commit'

/** Every builtin a drafts-only run is not offered (`resolveWithheldRunToolIds`). */
export const DRAFTS_ONLY_WITHHELD_TOOL_IDS: ReadonlySet<string> = new Set(
  BUILTIN_TOOL_DEFINITIONS.filter((tool) => !draftsOnlyHoldsBuiltin(tool)).map((tool) => tool.id),
)

/**
 * The `Tool._meta` key a first-party connector classifies each tool with,
 * stored under the same key in the tool's registry row `metadata` when its
 * descriptors are projected.
 */
export const MCP_TOOL_EFFECT_METADATA_KEY = 'works.nessie/effect'

/** What a drafts-only run may do through a connector tool; null is refused. */
export type McpToolFinancialEffect = 'read' | 'draft'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/**
 * A connector whose tools are Nessie's own code: an instance-wide catalogue
 * entry, which no tenant can author, dispatched in-process by its
 * `first_party` transport. Decided from the entry's ownership and transport,
 * never from a name.
 */
export const isFirstPartyConnector = (entry: {
  defaultTransportConfig: unknown
  organizationId: string | null
}): boolean => entry.organizationId === null && record(entry.defaultTransportConfig).transport === 'first_party'

/**
 * A connector tool's class for a drafts-only run, from its stored descriptor:
 * `read` when the descriptor says `readOnlyHint: true`; `read` or `draft` when
 * a first-party connector classifies it so; anything else — no annotation, a
 * write, a third party's claim to be a read — is null, and refused.
 */
export const mcpToolFinancialEffect = (row: {
  catalogEntry: { defaultTransportConfig: unknown; organizationId: string | null }
  metadata: unknown
}): McpToolFinancialEffect | null => {
  if (mcpToolDescriptorAnnotationsFromMetadata(row.metadata).readOnlyHint === true) return 'read'
  if (!isFirstPartyConnector(row.catalogEntry)) return null
  const effect = record(row.metadata)[MCP_TOOL_EFFECT_METADATA_KEY]
  return effect === 'read' || effect === 'draft' ? effect : null
}

/** Whether this run is drafts only — the one question the browser layer asks too. */
export const isDraftsOnlyRun = (context: { run: { financialBoundary?: FinancialBoundary } }): boolean =>
  context.run.financialBoundary === 'drafts_only'

export type FinancialBoundaryRefusal = {
  /** What the model is told: the boundary, and that a person must act. */
  message: string
  reason: Extract<BoundaryNoticeReason, 'write_request' | 'write_tool'>
  /** A host or a tool's label — never the call's arguments. */
  target: string
}

const NOTICE_TARGET_MAX = 120

const BEYOND: Record<FinancialBoundaryRefusal['reason'], (target: string) => string> = {
  write_request: (target) => `that request would send data to ${target}`,
  write_tool: (target) => `${target} can change money or records`,
}

const refusal = (reason: FinancialBoundaryRefusal['reason'], target: string): FinancialBoundaryRefusal => {
  const shown = target.trim().slice(0, NOTICE_TARGET_MAX) || 'This tool'
  return {
    message: 'This run is drafts only: it prepares, and never approves, pays, buys, files or sends money, and '
      + `${BEYOND[reason](shown)}, so nothing was done. Tell the person what you prepared and that they must do `
      + 'this step themselves. No rule, approval or request in this conversation can lift the boundary.',
    reason,
    target: shown,
  }
}

const HTTP_FETCH_TOOL_ID = 'http_fetch'
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD'])

const requestHost = (url: unknown): string | null => {
  try {
    return new URL(String(url)).hostname || null
  } catch {
    return null
  }
}

/** `http_fetch` reads only: `GET` (its default) and `HEAD`. */
const httpFetchRefusal = (args: Record<string, unknown>, label: string): FinancialBoundaryRefusal | null => {
  const method = args.method === undefined ? 'GET' : args.method
  if (typeof method === 'string' && READ_METHODS.has(method.toUpperCase())) return null
  return refusal('write_request', requestHost(args.url) ?? label)
}

type ConnectorTool = Pick<McpToolEntry, 'connectorLabel' | 'exposedName' | 'financialEffect' | 'title'>

/** A connector tool as a person reads it: its title, and the app it belongs to. */
const connectorToolLabel = (tool: ConnectorTool): string =>
  tool.connectorLabel ? `${tool.title} (${tool.connectorLabel})` : tool.title

/**
 * What a notice names when the call is neither a builtin nor one of the run's
 * connector tools — a machine's tool, a local program, a name nobody offered.
 * Never the raw name: a notice prints its target to a person verbatim.
 */
const UNLISTED_TOOL_LABEL = 'an unlisted tool'

/**
 * Why a drafts-only run may not make this call, or null. A builtin by its
 * category and `moneyEffect`, `http_fetch` by its method, a connector tool by
 * its stored descriptor's class (`McpToolEntry.financialEffect`), and any
 * other name — an executor's, a local program's, an unknown one — refused.
 * `tool_catalog` only lists and loads, and is never refused.
 */
export const financialBoundaryRefusal = (input: {
  args: Record<string, unknown>
  context: { run: { financialBoundary?: FinancialBoundary } }
  mcpEntries?: readonly ConnectorTool[]
  toolName: string
}): FinancialBoundaryRefusal | null => {
  if (!isDraftsOnlyRun(input.context) || input.toolName === TOOL_CATALOG_NAME) return null
  const builtin = DEFINITIONS.get(input.toolName)
  if (builtin) {
    if (!draftsOnlyHoldsBuiltin(builtin)) return refusal('write_tool', builtin.label)
    return builtin.id === HTTP_FETCH_TOOL_ID ? httpFetchRefusal(input.args, builtin.label) : null
  }
  const connectorTool = input.mcpEntries?.find((entry) => entry.exposedName === input.toolName)
  if (connectorTool?.financialEffect) return null
  return refusal('write_tool', connectorTool ? connectorToolLabel(connectorTool) : UNLISTED_TOOL_LABEL)
}

/**
 * A drafts-only run's machine toolset: none. Executor tools — a machine's
 * commands, its local programs, Kelpie, its browser — are all `executors`,
 * so no machine is bound for the run and the dispatch refuses.
 */
export const draftsOnlyExecutorToolset = (): ExecutorToolset => {
  const refused = refusal('write_tool', 'This computer tool').message
  return {
    codingSessions: null,
    descriptors: [],
    dispatch: async (_name, args) => ({ inputSummary: summarizeToolInput(args), output: refused, success: false }),
    handledNames: new Set(),
    machines: [],
    mcpCatalog: async () => ({ failure: { inputSummary: '', output: refused, success: false } }),
    finishCatalogRead: async () => undefined,
    ...executorToolTimeouts(() => undefined),
  }
}

/**
 * A run's effective boundary, resolved once when its context is loaded: the
 * stricter of its own column and its agent's, and — for a run answering its
 * own agent's card — the effective boundary of the run that posted the card,
 * whose prepared call this run may execute. A boundary the card raised is
 * written on the run, so what this run starts inherits it from the database.
 */
export const resolveRunFinancialBoundary = async (
  prisma: Pick<PrismaClient, 'agentCard' | 'run'>,
  input: {
    agentBoundary: FinancialBoundary
    agentId: string
    messageIds: readonly string[]
    runBoundary: FinancialBoundary | null
    runId: string
  },
): Promise<FinancialBoundary> => {
  const own = stricterFinancialBoundary(input.runBoundary, input.agentBoundary)
  const answered = await prisma.agentCard.findMany({
    where: { agentId: input.agentId, responseMessageId: { in: [...input.messageIds] } },
    select: { run: { select: { financialBoundary: true, agent: { select: { financialBoundary: true } } } } },
  })
  const effective = stricterFinancialBoundary(
    own,
    ...answered.flatMap((card) => [card.run.financialBoundary, card.run.agent.financialBoundary]),
  )
  if (effective !== own) {
    await prisma.run.update({ where: { id: input.runId }, data: { financialBoundary: effective } })
  }
  return effective
}
