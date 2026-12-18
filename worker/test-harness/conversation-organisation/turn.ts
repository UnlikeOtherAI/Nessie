/**
 * One evaluation turn run to its end, as production's loop would offer it:
 * the run's tool catalogue built by production's projection
 * (`createRunToolCatalog`) over the evaluated builtins, its descriptors
 * re-read each round, and every call passed through production's dispatch
 * gate (`createCatalogDispatch`), so a call to a tool the catalogue has not
 * made active is refused with production's own correctable answer and never
 * counts. Of the calls the gate admits, `tool_catalog` is answered by the
 * catalogue and the listing tools with fixed, invented results; a move, a
 * schedule, a cancellation or a new conversation is recorded and answered
 * with a stub, never executed. The turn stops at a written answer or after
 * `MAX_ROUNDS` model calls.
 */
import { BUILTIN_TOOL_DEFINITIONS, TOOL_CATALOG_NAME, type ProviderMessage, type ToolCatalog } from '@nessie/runtime'
import { createCatalogDispatch } from '../../src/run/execute/catalog-dispatch.js'
import { holdStartupTools, offerConversationMove } from '../../src/run/execute/startup-tools.js'
import type { ToolActorContext } from '../../src/run/execute/tool-authorization.js'
import { AgentConversationMoveInputSchema } from '../../src/run/pa-tools/agent-conversation-move.js'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { complete, type Endpoint } from '../agent-communication/model.js'
import { scenarioMessages } from '../agent-communication/scenario-prompt.js'
import { id } from '../agent-communication/scenarios/shared.js'
import type { JudgeInput } from '../agent-communication/types.js'
import { DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, TOOLS, type OrganisationCase } from './cases.js'
import type { Call } from './grade.js'

export const MAX_ROUNDS = 6

/** The evaluated builtins as a run's catalogue holds them; no MCP connector and no computer. */
export const evaluationCatalog = (offerMove = false): ToolCatalog => {
  const builtins = BUILTIN_TOOL_DEFINITIONS.filter((tool) => TOOLS.includes(tool.id))
  if (builtins.length !== TOOLS.length) throw new Error('a tool this evaluation offers is not a builtin tool')
  const catalog = createRunToolCatalog({
    builtins,
    mcpToolset: {
      entries: [], managedResearchToolNames: new Set(), timeoutErrorFor: () => null,
      dispatch: async () => { throw new Error('The conversation-organisation evaluation dispatches nothing.') },
    },
    executorDescriptors: [],
  })
  holdStartupTools(catalog, { liveRequester: true })
  offerConversationMove(catalog, true, offerMove)
  return catalog
}

const CONVERSATIONS = [
  'Conversations with Mira (3)',
  `- Invoices and planning · your DM with Mira · active · reports: "Weekly unpaid invoices check" · threadId=${THIS_CHAT}`,
  `- Finance · your DM with Mira · active · threadId=${OTHER_CHAT}`,
  `- Offsite · your DM with Mira · idle · threadId=${id('organisation:thread:offsite')}`,
  'nextCursor=none',
].join('\n')

/** The schedules the case's run fact names as reporting here, and no other. */
const schedulesOf = (entry: OrganisationCase): string => [
  `- "Weekly unpaid invoices check" (id ${SCHEDULE}) · cron "0 9 * * 1" (UTC) · reports into threadId=${THIS_CHAT}`,
  ...(entry.scenario.prompt?.conversationPlace?.includes(DIGEST)
    ? [`- "Daily standup digest" (id ${DIGEST}) · cron "0 8 * * 1-5" (UTC) · reports into threadId=${THIS_CHAT}`]
    : []),
].join('\n')

/** What each admitted call answers here: the catalogue for real, a listing as a fixture, anything else as a stub. */
const answer = (entry: OrganisationCase, call: Call): string => {
  if (call.name === 'agent_conversations_list') return CONVERSATIONS
  if (call.name === 'list_scheduled_tasks') return schedulesOf(entry)
  return `${call.name} was recorded by the evaluation and not run. Treat it as done and answer the person.`
}

export type TurnResult = {
  calls: Call[]
  workThisTurn: JudgeInput['workThisTurn']
  text: string
  rounds: number
  ended: 'answer' | 'round_limit'
}

/**
 * Production's gate over this catalogue: every call it admits is authorised
 * (the evaluation runs as the person, who may use every evaluated tool),
 * recorded and answered; anything else gets the gate's own refusal.
 */
export const evaluationDispatch = (catalog: ToolCatalog, entry: OrganisationCase, calls: Call[]) =>
  createCatalogDispatch({
    authorize: async () => ({ decision: 'allow' as const, toolActorContext: {} as ToolActorContext }),
    catalog,
    canonical: (name, args) => ({ name, args }),
    dispatchArgs: (_name, args) => args,
    executeAuthorized: async (name, args) => {
      const call = { name, arguments: args }
      calls.push(call)
      if (name === TOOL_CATALOG_NAME) {
        const { output, success } = catalog.execute(args)
        return { inputSummary: name, output, success }
      }
      if (name === 'agent_conversation_move') {
        const input = AgentConversationMoveInputSchema.safeParse(args)
        if (!input.success) return { inputSummary: name, output: input.error.message, success: false }
        if (entry.refusal) return { inputSummary: name, output: entry.refusal, success: false }
      }
      return { inputSummary: name, output: answer(entry, call), success: true }
    },
    normalizeToolName: (name) => name,
  })

export const runTurn = async (agent: Endpoint, entry: OrganisationCase): Promise<TurnResult> => {
  const catalog = evaluationCatalog(entry.scenario.offerMove)
  const messages: ProviderMessage[] = scenarioMessages(entry.scenario)
  const calls: Call[] = []
  const workThisTurn: JudgeInput['workThisTurn'] = []
  const dispatch = evaluationDispatch(catalog, entry, calls)
  let text = ''
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const completion = await complete(agent, { messages, tools: catalog.snapshot().descriptors, stream: true })
    text = completion.outputText
    messages.push({ role: 'assistant', content: completion.outputText, toolCalls: completion.toolCalls })
    if (completion.toolCalls.length === 0) return { calls, workThisTurn, text, rounds: round, ended: 'answer' }
    for (const toolCall of completion.toolCalls) {
      const result = await dispatch.executeTool(toolCall.toolName, toolCall.arguments, toolCall.toolCallId)
      workThisTurn.push({ tool: toolCall.toolName, arguments: toolCall.arguments,
        result: result.output, success: result.success })
      messages.push({ role: 'tool', toolCallId: toolCall.toolCallId, content: result.output })
    }
  }
  return { calls, workThisTurn, text, rounds: MAX_ROUNDS, ended: 'round_limit' }
}
