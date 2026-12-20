/**
 * Builds a scenario's model input with production's own code: the system
 * anchor and conversation from `buildModelPrompt`, the turn's scripted tool
 * exchanges closed by the loop's `appendClosedToolExchange` (truncation and
 * the `[Retained evidence: …]` footer included, and no tool-call id footer,
 * which only a delegated worker's results carry), then `withProductAwareness`.
 * Any change to those prompts is exercised here without touching a scenario.
 */
import { createHash } from 'node:crypto'
import {
  BUILTIN_TOOL_DEFINITIONS, BUILTIN_TOOL_IDS, TOOL_CATALOG_NAME, type ProviderMessage, type ToolSchemaDescriptor,
} from '@nessie/runtime'
import { buildModelPrompt } from '../../src/run/execute/prompt.js'
import { withProductAwareness } from '../../src/run/execute/product-awareness.js'
import { threadLabelOf } from '../../src/run/execute/thread-token.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { StoredConversationMessage } from '../../src/run/execute/conversation-types.js'
import { appendClosedToolExchange } from '../../src/run/loop-working-context.js'
import type { ExecutedToolResult } from '../../src/run/tool-batch.js'
import type { PreparedCase, Scenario } from './types.js'

/** Same text in every variant and both modes; part of the harness, not of the product. */
export const WRITE_REPLY_NUDGE = 'Write your reply to the person now, from the work above. Do not call tools.'

/** Deterministic, invented UUID-shaped id; never a production value. */
export const inventedId = (seed: string): string => {
  const hex = createHash('sha256').update(`agent-communication:${seed}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * The fields of `RunContext` that `buildModelPrompt` reads, and nothing else:
 * `agent.{id,name,systemPrompt,speakingStyle,parentAgentId}`, `coreDocuments`,
 * `channel.{dashboardId,projectId}`, `publishedSkillIndex`,
 * `alwaysSkillDocuments`, `replyRootMessageId`, `workerAssignment` and
 * `run.{id,triggerId}`. The cast is confined here because a full run context
 * carries a database, an actor and a toolset this evaluation must not have.
 */
const fixtureRunContext = (scenario: Scenario): RunContext => {
  const seed = scenario.name
  const coreDocuments = [
    { role: 'identity' as const, versionId: inventedId(`${seed}:agents-md`), markdown: scenario.agent.agentsMd },
    ...(scenario.agent.personality ? [{ role: 'working_rules' as const,
      versionId: inventedId(`${seed}:personality`), markdown: scenario.agent.personality }] : []),
  ]
  const partial = {
    agent: { id: inventedId(`${seed}:agent`), name: scenario.agent.name, systemPrompt: null,
      speakingStyle: null, parentAgentId: null },
    coreDocuments,
    channel: { id: inventedId(`${seed}:channel`), dashboardId: null,
      organizationId: inventedId('organization'), projectId: null },
    alwaysSkillDocuments: [],
    run: { id: inventedId(`${seed}:run`), triggerId: scenario.unattended ? inventedId(`${seed}:trigger`) : null },
  }
  return partial as unknown as RunContext
}

export const descriptorFor = (id: string): ToolSchemaDescriptor | null => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === id)
  return definition ? { toolName: definition.id, description: definition.description,
    inputSchema: definition.parameters } : null
}

/** Every named tool must be a real one, so the work reads like production's. */
export const validateScenario = (scenario: Scenario): void => {
  const known = (id: string) => id === TOOL_CATALOG_NAME || BUILTIN_TOOL_IDS.has(id)
  for (const id of [...scenario.tools, ...scenario.access]) {
    if (!known(id)) throw new Error(`${scenario.name}: "${id}" is not a builtin tool id`)
  }
  for (const call of scenario.work.flatMap(step => step.calls)) {
    if (!scenario.tools.includes(call.tool)) {
      throw new Error(`${scenario.name}: call to "${call.tool}" is missing from tools`)
    }
  }
  if (scenario.expect.outcome === 'quiet' && !scenario.unattended) {
    throw new Error(`${scenario.name}: only an unattended run can expect the quiet mark`)
  }
}

const conversationOf = (scenario: Scenario, requestId: string): StoredConversationMessage[] => [
  ...scenario.history.map((turn, index): StoredConversationMessage => {
    const id = inventedId(`${scenario.name}:turn:${index}`)
    return {
      id, role: turn.role, content: turn.content, threadLabel: threadLabelOf({ id }),
      ...(turn.authorAgentName ? { authorAgentId: inventedId(`${turn.authorAgentName}:agent`),
        authorAgentName: turn.authorAgentName } : {}),
    }
  }),
  ...(scenario.unattended ? [] : [{ id: requestId, role: 'user' as const, content: scenario.request,
    threadLabel: threadLabelOf({ id: requestId }) }]),
]

/** The turn's work as the loop leaves it in the transcript. */
const appendWork = (messages: ProviderMessage[], scenario: Scenario): void => {
  scenario.work.forEach((step, stepIndex) => {
    const calls = step.calls.map((call, callIndex) => ({
      ...call, toolCallId: `call_${inventedId(`${scenario.name}:${stepIndex}:${callIndex}`).slice(0, 8)}`,
      seed: `${scenario.name}:${stepIndex}:${callIndex}`,
    }))
    messages.push({ role: 'assistant', content: step.text ?? null,
      toolCalls: calls.map(call => ({ toolCallId: call.toolCallId, toolName: call.tool, arguments: call.arguments })) })
    const results: ExecutedToolResult[] = calls.map(call => {
      const success = call.success !== false
      return {
        inputSummary: call.tool, success, toolCallId: call.toolCallId, toolName: call.tool,
        output: call.result,
        evidenceRef: inventedId(`${call.seed}:evidence`),
        ...(success ? { toolCallRecordId: inventedId(`${call.seed}:record`) } : {}),
      }
    })
    // Scenarios are ordinary runs, never delegated workers.
    appendClosedToolExchange(messages, results, { toolCallReceipts: false })
  })
}

/**
 * The transcript production would send for this turn, built by the real
 * prompt builder and product-awareness step, before this harness asks for a
 * written reply. The conversation-organisation evaluation reads the model's
 * tool choice from the same transcript.
 */
export const scenarioMessages = (scenario: Scenario): ProviderMessage[] => {
  validateScenario(scenario)
  const context = fixtureRunContext(scenario)
  const requestId = inventedId(`${scenario.name}:request`)
  const access = new Set(scenario.access)
  const messages = buildModelPrompt(conversationOf(scenario, requestId), context, scenario.request, null, {
    // A saved trigger's instructions arrive as the direct prompt, not as a person's message.
    ...(scenario.unattended ? {} : { trigger: { id: requestId, rootMessageId: null } }),
    hasScheduleTask: !scenario.unattended && access.has('schedule_task'),
    hasCalendarUpdate: access.has('calendar_event_update'),
    hasCalendarSearch: access.has('calendar_events_list'),
    hasIntegrationGuide: access.has(TOOL_CATALOG_NAME),
    interactive: !scenario.unattended,
    now: new Date(scenario.now),
    ...(scenario.prompt?.todoFacts ? { todoFacts: scenario.prompt.todoFacts } : {}),
    ...(scenario.prompt?.hasAccountConnectionsTool ? { hasAccountConnectionsTool: true } : {}),
    ...(scenario.prompt?.conversationPlace ? { conversationPlace: scenario.prompt.conversationPlace } : {}),
  })
  appendWork(messages, scenario)
  return withProductAwareness(messages, {
    ...(scenario.agent.identity ? { agent: scenario.agent.identity } : {}),
    conversation: scenario.conversation ?? { type: 'dm' },
    catalog: { hasOperation: (id: string) => access.has(id) },
  })
}

export const prepareScenario = (scenario: Scenario): PreparedCase => {
  const informed = scenarioMessages(scenario)
  // A written reply is asked for outright and no tools are sent. The quiet
  // case keeps production's shape: its tools on offer and no nudge, because
  // the nudge would ask for exactly the chat text that case must not write.
  const quiet = scenario.expect.outcome === 'quiet'
  const text = (message: ProviderMessage | undefined) => message?.content ?? ''
  const accessLine = text(informed.at(-1))
  const tools = quiet ? scenario.tools.map(descriptorFor).filter((tool): tool is ToolSchemaDescriptor => !!tool) : []
  return {
    mode: 'scenario', case: scenario.name, variant: 'current',
    messages: quiet ? informed : [...informed, { role: 'system', content: WRITE_REPLY_NUDGE }],
    tools, stream: !scenario.unattended, operationNames: scenario.tools, expectQuiet: quiet,
    judge: {
      conversationBefore: scenario.history.map(turn => ({ role: turn.role,
        content: turn.authorAgentName ? `${turn.authorAgentName}: ${turn.content}` : turn.content })),
      request: scenario.request,
      agentInstructions: `${text(informed[0])}\n\n${accessLine}`,
      workThisTurn: [
        ...(scenario.prompt?.todoFacts ? [{ note: 'Run facts the agent was given: open to-dos '
          + JSON.stringify(scenario.prompt.todoFacts.openInstances) }] : []),
        ...scenario.work.flatMap(step => step.calls.map(call => ({ tool: call.tool, arguments: call.arguments,
          result: call.result, success: call.success !== false }))),
      ],
      mustConvey: scenario.expect.mustConvey,
      personAskedForReferences: scenario.expect.personAskedForReferences ?? false,
    },
  }
}
