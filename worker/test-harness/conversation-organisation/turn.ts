/**
 * One evaluation turn run to its end, as production's loop would offer it:
 * the run's tool catalogue built by production's projection
 * (`createRunToolCatalog`) over the evaluated builtins, its descriptors
 * re-read each round, `tool_catalog` answered by that catalogue, and the
 * listing tools answered with fixed, invented results. No other tool runs:
 * a move, a schedule, a cancellation or a new conversation is recorded and
 * answered with a stub, never executed. The turn stops at a written answer
 * or after `MAX_ROUNDS` model calls.
 */
import { BUILTIN_TOOL_DEFINITIONS, TOOL_CATALOG_NAME, type ProviderMessage, type ToolCatalog } from '@nessie/runtime'
import { createRunToolCatalog } from '../../src/run/tool-catalog-adapter.js'
import { complete, type Endpoint } from '../agent-communication/model.js'
import { scenarioMessages } from '../agent-communication/scenario-prompt.js'
import { id } from '../agent-communication/scenarios/shared.js'
import { DIGEST, OTHER_CHAT, SCHEDULE, THIS_CHAT, TOOLS, type OrganisationCase } from './cases.js'
import type { Call } from './grade.js'

export const MAX_ROUNDS = 6

/** The evaluated builtins as a run's catalogue holds them; no MCP connector and no computer. */
export const evaluationCatalog = (): ToolCatalog => {
  const builtins = BUILTIN_TOOL_DEFINITIONS.filter((tool) => TOOLS.includes(tool.id))
  if (builtins.length !== TOOLS.length) throw new Error('a tool this evaluation offers is not a builtin tool')
  return createRunToolCatalog({
    builtins,
    mcpToolset: {
      entries: [], managedResearchToolNames: new Set(), timeoutErrorFor: () => null,
      dispatch: async () => { throw new Error('The conversation-organisation evaluation dispatches nothing.') },
    },
    executorDescriptors: [],
  })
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

/** What each tool answers here: the catalogue for real, a listing as a fixture, anything else as a stub. */
const answer = (catalog: ToolCatalog, entry: OrganisationCase, call: Call): string => {
  if (call.name === TOOL_CATALOG_NAME) return catalog.execute(call.arguments).output
  if (call.name === 'agent_conversations_list') return CONVERSATIONS
  if (call.name === 'list_scheduled_tasks') return schedulesOf(entry)
  return `${call.name} was recorded by the evaluation and not run. Treat it as done and answer the person.`
}

export type TurnResult = { calls: Call[]; text: string; rounds: number; ended: 'answer' | 'round_limit' }

export const runTurn = async (agent: Endpoint, entry: OrganisationCase): Promise<TurnResult> => {
  const catalog = evaluationCatalog()
  const messages: ProviderMessage[] = scenarioMessages(entry.scenario)
  const calls: Call[] = []
  let text = ''
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    const completion = await complete(agent, { messages, tools: catalog.snapshot().descriptors, stream: true })
    text = completion.outputText
    messages.push({ role: 'assistant', content: completion.outputText, toolCalls: completion.toolCalls })
    if (completion.toolCalls.length === 0) return { calls, text, rounds: round, ended: 'answer' }
    for (const toolCall of completion.toolCalls) {
      const call = { name: toolCall.toolName, arguments: toolCall.arguments }
      calls.push(call)
      messages.push({ role: 'tool', toolCallId: toolCall.toolCallId, content: answer(catalog, entry, call) })
    }
  }
  return { calls, text, rounds: MAX_ROUNDS, ended: 'round_limit' }
}
