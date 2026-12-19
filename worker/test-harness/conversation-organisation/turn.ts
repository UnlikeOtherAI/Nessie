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
import { wrapTool } from '../../src/run/tool-util.js'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { complete, type Endpoint } from '../agent-communication/model.js'
import { scenarioMessages } from '../agent-communication/scenario-prompt.js'
import { createReceipts } from './receipts.js'
import type { JudgeInput } from '../agent-communication/types.js'
import { TOOLS, type OrganisationCase } from './cases.js'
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

export type TurnResult = {
  calls: Call[]
  workThisTurn: Array<JudgeInput['workThisTurn'][number] & { admitted: boolean }>
  text: string
  rounds: number
  ended: 'answer' | 'round_limit'
}

/**
 * Production's gate over this catalogue: every call it admits is authorised
 * (the evaluation runs as the person, who may use every evaluated tool),
 * recorded and answered; anything else gets the gate's own refusal.
 */
export const evaluationDispatch = (catalog: ToolCatalog, entry: OrganisationCase, calls: Call[]) => {
  const receipt = createReceipts(entry)
  return createCatalogDispatch({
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
      return wrapTool(name, async () => ({ outputPreview: receipt(call) }))
    },
    normalizeToolName: (name) => name,
  })
}

export const runTurn = async (agent: Endpoint, entry: OrganisationCase): Promise<TurnResult> => {
  const catalog = evaluationCatalog(entry.scenario.offerMove)
  const messages: ProviderMessage[] = scenarioMessages(entry.scenario)
  const calls: Call[] = []
  const workThisTurn: TurnResult['workThisTurn'] = []
  const dispatch = evaluationDispatch(catalog, entry, calls)
  let text = ''
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const completion = await complete(agent, { messages, tools: catalog.snapshot().descriptors, stream: true })
    text = completion.outputText
    messages.push({ role: 'assistant', content: completion.outputText, toolCalls: completion.toolCalls })
    if (completion.toolCalls.length === 0) return { calls, workThisTurn, text, rounds: round, ended: 'answer' }
    // Loading a tool cannot authorise a sibling call the model already emitted.
    const batch = await Promise.all(completion.toolCalls.map(async toolCall => ({
      toolCall, plan: await dispatch.prepareTool(toolCall.toolName, toolCall.arguments, toolCall.toolCallId),
    })))
    for (const { toolCall, plan } of batch) {
      if (plan.kind !== 'execute') throw new Error('Unexpected approval in the isolated evaluation')
      const count = calls.length
      const result = await plan.execute()
      workThisTurn.push({ tool: toolCall.toolName, arguments: toolCall.arguments,
        result: result.output, success: result.success, admitted: calls.length > count })
      messages.push({ role: 'tool', toolCallId: toolCall.toolCallId, content: result.output })
    }
  }
  return { calls, workThisTurn, text, rounds: MAX_ROUNDS, ended: 'round_limit' }
}
