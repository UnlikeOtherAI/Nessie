import assert from 'node:assert/strict'
import test from 'node:test'
import { AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION } from '@nessie/schemas'

import {
  BUILTIN_TOOL_DEFINITIONS,
  type InferenceResult,
  type ProviderToolCall,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'

import { HISTORY_LOOKUP_TOOL_IDS, runHistoryLookup, type HistoryLookupContext } from './history-lookup.js'
import type { ToolActorContext } from './execute/tool-authorization.js'

const CHANNEL_ID = '00000000-0000-4000-8000-000000000002'
const OTHER_CHANNEL_ID = '00000000-0000-4000-8000-000000000099'

const readDefinitions = BUILTIN_TOOL_DEFINITIONS.filter((definition) =>
  (HISTORY_LOOKUP_TOOL_IDS as readonly string[]).includes(definition.id))

const inference = (
  outputText: string,
  toolCalls: ProviderToolCall[] = [],
): InferenceResult => ({
  finishReason: toolCalls.length > 0 ? 'tool-call' : 'stop',
  invocations: [{
    invocationId: '11111111-1111-4111-8111-111111111111',
    latencyMs: 1,
    model: 'test-model',
    operationType: 'chat',
    provider: 'openai',
    requestId: 'req-1',
    usage: { totalTokens: 10 },
  }],
  model: 'test-model',
  outputText,
  provider: 'openai',
  requestId: 'req-1',
  toolCalls,
})

const makeContext = (script: InferenceResult[], overrides: Partial<HistoryLookupContext> = {}) => {
  const executed: Array<{ args: Record<string, unknown>; toolName: string }> = []
  const authorized: Array<{ args: Record<string, unknown>; toolName: string }> = []
  const offered: ToolSchemaDescriptor[][] = []
  let turn = 0
  const selected = script.flatMap((step) => step.toolCalls.map((call) => call.toolName))
    .filter((name) => readDefinitions.some((definition) => definition.id === name))
  let loaded = selected.length === 0
  const context: HistoryLookupContext = {
    authorizeSubAgentTool: async (toolName, args) => {
      authorized.push({ args, toolName })
      return { decision: 'allow', executionArgs: args, toolActorContext: {} as ToolActorContext }
    },
    channelId: CHANNEL_ID,
    definitions: readDefinitions,
    executeBuiltinTool: async (toolName, args) => {
      executed.push({ args, toolName })
      return { inputSummary: toolName, output: 'Messages in #random, newest first (0)', success: true }
    },
    runInference: async (messages, tools) => {
      assert.ok(messages.some((message) => message.role === 'system'
        && message.content?.includes(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION)))
      offered.push(tools)
      if (!loaded) {
        loaded = true
        return inference('', [{ arguments: { action: 'load', operationIds: selected },
          toolCallId: 'catalog-load', toolName: 'tool_catalog' }])
      }
      const next = script[turn]
      turn += 1
      assert.ok(next, 'the sub-agent asked for more turns than the script holds')
      return next
    },
    ...overrides,
  }
  return { authorized, context, executed, offered }
}

test('the sub-agent starts with the gateway and intrinsic feedback, without history read schemas', async () => {
  const { context, offered } = makeContext([inference('Nothing was said about it.')])

  const result = await runHistoryLookup({ question: 'Was the launch date mentioned?' }, context)

  assert.equal(result.success, true)
  assert.equal(result.output, 'Nothing was said about it.')
  assert.deepEqual(offered[0]?.map((tool) => tool.toolName), ['tool_catalog', 'system_tool_feedback'])
  for (const tool of offered[0] ?? []) {
    const schema = tool.inputSchema as { properties: Record<string, unknown>; required: string[] }
    assert.equal('channelId' in schema.properties, false)
    assert.equal(schema.required.includes('channelId'), false)
  }
})

test('intrinsic feedback keeps its strict procedural arguments without a history channel injection', async () => {
  const args = { title: 'History procedure', expected: 'Clear paging.', discovered: 'Use the cursor.',
    effort: 'Several extra reads.', tools: ['message_history'] }
  const { context, executed } = makeContext([
    inference('', [{ toolCallId: 'report', toolName: 'system_tool_feedback', arguments: args }]),
    inference('Finished.'),
  ])
  await runHistoryLookup({ question: 'Find the launch decision.' }, context)
  assert.deepEqual(executed, [{ args, toolName: 'system_tool_feedback' }])
})

test('every nested read is bound to the lookup\'s conversation, whatever the model passes', async () => {
  const { authorized, context, executed, offered } = makeContext([
    inference('', [
      { arguments: { limit: 50 }, toolCallId: 'call_1', toolName: 'message_history' },
      {
        arguments: { channelId: OTHER_CHANNEL_ID, query: 'launch' },
        toolCallId: 'call_2',
        toolName: 'message_search',
      },
    ]),
    inference('It was not mentioned.'),
  ])

  const result = await runHistoryLookup({ question: 'Was the launch date mentioned?' }, context)

  assert.equal(result.success, true)
  assert.deepEqual(offered[1]?.map((tool) => tool.toolName).sort(),
    ['message_history', 'message_search', 'system_tool_feedback', 'tool_catalog'])
  assert.deepEqual(executed, [
    { args: { channelId: CHANNEL_ID, limit: 50 }, toolName: 'message_history' },
    { args: { channelId: CHANNEL_ID, query: 'launch' }, toolName: 'message_search' },
  ])
  // The gate judges the call that will run, not the one the model wrote.
  assert.deepEqual(authorized.map((call) => call.args['channelId']), [CHANNEL_ID, CHANNEL_ID])
  assert.equal(result.invocations.length, 3)
})

test('the shared job budget can stop a bound history read before dispatch', async () => {
  const metered: string[] = []
  const { context, executed } = makeContext([
    inference('', [{ arguments: { channelId: OTHER_CHANNEL_ID }, toolCallId: 'budget-call', toolName: 'message_history' }]),
    inference('The job budget prevented this read.'),
  ], {
    wrapToolCall: async (name, args, work) => {
      metered.push(name)
      if (name === 'tool_catalog') return work()
      assert.equal(args['channelId'], OTHER_CHANNEL_ID)
      throw new Error('The supervising job reached its shared tool-call limit.')
    },
  })
  await runHistoryLookup({ question: 'What was decided?' }, context)
  assert.deepEqual(metered, ['tool_catalog', 'message_history'])
  assert.deepEqual(executed, [])
})

test('a tool outside the read set is refused without reaching the gate', async () => {
  const { authorized, context, executed } = makeContext([
    inference('', [{ arguments: { content: 'hi' }, toolCallId: 'call_1', toolName: 'send_message' }]),
    inference('I could not read further.'),
  ])

  await runHistoryLookup({ question: 'What did we decide?' }, context)

  assert.deepEqual(executed, [])
  assert.deepEqual(authorized, [])
})

test('a denied nested read returns the gate\'s own result', async () => {
  const { context, executed } = makeContext(
    [
      inference('', [{ arguments: {}, toolCallId: 'call_1', toolName: 'message_history' }]),
      inference('I may not read that conversation.'),
    ],
    {
      authorizeSubAgentTool: async () => ({
        decision: 'deny',
        result: { inputSummary: 'message_history', output: 'Tool is not allowed.', success: false },
      }),
    },
  )

  const result = await runHistoryLookup({ question: 'What did we decide?' }, context)

  assert.deepEqual(executed, [])
  assert.equal(result.output, 'I may not read that conversation.')
})

test('a lookup with no question, or on a run that may not read history, fails before any inference', async () => {
  const blank = makeContext([])
  const blankResult = await runHistoryLookup({ question: '   ' }, blank.context)
  assert.equal(blankResult.success, false)
  assert.match(blankResult.output, /"question" is required/)
  assert.equal(blank.offered.length, 0)

  const unread = makeContext([], {
    definitions: readDefinitions.filter((definition) => definition.id !== 'message_history'),
  })
  const unreadResult = await runHistoryLookup({ question: 'What did we decide?' }, unread.context)
  assert.equal(unreadResult.success, false)
  assert.match(unreadResult.output, /may not read message history/)
  assert.equal(unread.offered.length, 0)
})
