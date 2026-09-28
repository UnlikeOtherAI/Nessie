import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  type InferenceResult,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'

import { runDelegate } from './delegate.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from './inline-worker-policy.js'
import { parseOrganizationId } from '@nessie/schemas'

import type { ToolAuthorizationDecision } from './execute/tool-authorization.js'
import type { McpToolset } from './mcp-toolset.js'
import { resolveAgentTools } from './tool-policy.js'

/**
 * `delegate` is an ordinary builtin for agent runs (spec §9): the model can
 * only fan discovery out to sub-agents if it is actually advertised. These
 * tests pin the advertisement contract and the sub-agent's isolated toolset.
 */

const enabledBuiltinIds = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))

const advertisedToolNames = (
  toolPolicy: Record<string, boolean> | null,
  agentKind: 'personal_assistant' | 'shared',
): string[] =>
  resolveAgentTools(
    enabledBuiltinIds,
    BUILTIN_TOOL_DEFINITIONS,
    toolPolicy,
    null,
    agentKind,
  ).descriptors.map((descriptor) => descriptor.toolName)

test('delegate is advertised to a personal assistant and to a shared agent', () => {
  assert.ok(advertisedToolNames(null, 'personal_assistant').includes('delegate'))
  assert.ok(advertisedToolNames(null, 'shared').includes('delegate'))
})

test('delegate is an ordinary builtin, not an explicit-grant tool', () => {
  const definition = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'delegate')
  assert.ok(definition)
  assert.notEqual(definition.requiresExplicitGrant, true)
  assert.notEqual(definition.personalAssistantOnly, true)
  assert.deepEqual(definition.parameters.required, ['task'])
  assert.deepEqual(Object.keys(definition.parameters.properties).sort(), ['hint', 'task'])
})

test('a toolPolicy deny removes delegate like any other builtin', () => {
  const names = advertisedToolNames({ delegate: false }, 'shared')
  assert.ok(!names.includes('delegate'))
  // Unrelated builtins are untouched by the deny.
  assert.ok(names.includes('web_search'))
  // The Personal Assistant holds every builtin whatever its policy says.
  assert.ok(advertisedToolNames({ delegate: false }, 'personal_assistant').includes('delegate'))
})

const webSearchDescriptor: ToolSchemaDescriptor = {
  toolName: 'web_search',
  description: 'Search the web.',
  inputSchema: { type: 'object', properties: {} },
}

const emptyMcpView = () => ({
  descriptors: [],
  handledNames: new Set<string>(),
  dispatch: async () => {
    throw new Error('no MCP tools in this test')
  },
})

const emptyMcpToolset = (): McpToolset =>
  ({
    createView: emptyMcpView,
    timeoutErrorFor: () => null,
  }) as unknown as McpToolset

const allowAll: () => Promise<ToolAuthorizationDecision> = async () => ({
  decision: 'allow',
  toolActorContext: {
    actor: { actorType: 'user', actorId: 'user-1' },
    tenant: { organizationId: parseOrganizationId('11111111-1111-4111-8111-111111111111') },
    actionContext: { requestId: 'req-1' },
  },
})

const inferenceResult = (
  over: Partial<InferenceResult> = {},
): InferenceResult => ({
  invocations: [],
  model: 'test-model',
  outputText: '',
  provider: 'openai' as InferenceResult['provider'],
  requestId: 'req-1',
  toolCalls: [],
  ...over,
})

test('a delegate sub-agent is never shown the delegate tool itself', async () => {
  const advertised: string[][] = []
  const prompts: ProviderMessage[][] = []
  const result = await runDelegate(
    { task: 'Find the current pricing page.' },
    {
      mcpToolset: emptyMcpToolset(),
      mcpView: emptyMcpView(),
      runInference: async (
        messages: ProviderMessage[],
        tools: ToolSchemaDescriptor[],
      ) => {
        prompts.push(messages)
        advertised.push(tools.map((tool) => tool.toolName))
        return inferenceResult({ outputText: 'Pricing starts at $10/month.' })
      },
      authorizeSubAgentTool: allowAll,
      executeBuiltinTool: async () => {
        throw new Error('not called')
      },
      // Enforce the boundary even if a caller accidentally supplies fan-out
      // or main-loop-only tools; schema discovery uses the same filter.
      builtinDescriptors: [webSearchDescriptor, ...[...INLINE_WORKER_DENIED_TOOL_IDS].map((toolName) => ({
        ...webSearchDescriptor, toolName,
      }))],
    },
  )

  assert.equal(result.success, true)
  assert.ok(advertised.length > 0)
  for (const names of advertised) {
    assert.deepEqual(names, ['web_search'])
  }
  assert.match(
    String(prompts[0]?.find((message) => message.role === 'system')?.content),
    /call card_post with a secret block/,
  )
})

test('a sub-agent that calls delegate anyway is refused, not recursed', async () => {
  let turn = 0
  const result = await runDelegate(
    { task: 'Research competitors.', hint: 'web search' },
    {
      mcpToolset: emptyMcpToolset(),
      mcpView: emptyMcpView(),
      runInference: async () => {
        turn += 1
        return turn === 1
          ? inferenceResult({
            toolCalls: [
              { toolCallId: 'call-1', toolName: 'delegate', arguments: { task: 'deeper' } },
            ],
          })
          : inferenceResult({ outputText: 'Done.' })
      },
      authorizeSubAgentTool: allowAll,
      executeBuiltinTool: async () => {
        throw new Error('not called')
      },
      builtinDescriptors: [webSearchDescriptor],
    },
  )

  assert.equal(result.success, true)
  assert.equal(result.output, 'Done.')
  assert.equal(turn, 2)
})


test('parent cancellation reaches the utility provider and prevents its returned tool calls', async () => {
  const controller = new AbortController()
  let dispatched = 0
  let inferred = 0
  const result = await runDelegate({ task: 'Inspect the documentation.' }, {
    signal: controller.signal,
    mcpToolset: emptyMcpToolset(),
    mcpView: emptyMcpView(),
    authorizeSubAgentTool: allowAll,
    builtinDescriptors: [webSearchDescriptor],
    executeBuiltinTool: async () => {
      dispatched += 1
      return { inputSummary: '', output: '', success: true }
    },
    runInference: async (_messages, _tools, captured) => {
      inferred += 1
      assert.ok(captured?.signal)
      controller.abort()
      assert.equal(captured.signal.aborted, true)
      return inferenceResult({
        toolCalls: [{ toolCallId: 'late-call', toolName: 'web_search', arguments: {} }],
      })
    },
  })
  assert.equal(result.success, false)
  assert.equal(inferred, 1)
  assert.equal(dispatched, 0)
})

test('inline budget accounting gates both builtin and MCP dispatch', async () => {
  for (const mcp of [false, true]) {
    let dispatched = 0
    let metered = 0
    let turn = 0
    const toolName = mcp ? 'docs_search' : 'web_search'
    const descriptor = { ...webSearchDescriptor, toolName }
    const dispatch = async () => {
      dispatched += 1
      return { inputSummary: '', output: 'Unexpected dispatch', success: true }
    }
    const result = await runDelegate({ task: 'Read the evidence.' }, {
      mcpToolset: emptyMcpToolset(),
      mcpView: mcp
        ? { descriptors: [descriptor], handledNames: new Set([toolName]), dispatch }
        : emptyMcpView(),
      authorizeSubAgentTool: allowAll,
      builtinDescriptors: mcp ? [] : [descriptor],
      executeBuiltinTool: dispatch,
      wrapToolCall: async (name) => {
        assert.equal(name, toolName)
        metered += 1
        throw new Error('The supervising job reached its shared tool-call limit.')
      },
      runInference: async () => ++turn === 1
        ? inferenceResult({ toolCalls: [{ toolCallId: 'budget-call', toolName, arguments: {} }] })
        : inferenceResult({ outputText: 'The job budget prevented this read.' }),
    })
    assert.equal(metered, 1)
    assert.equal(dispatched, 0)
    assert.equal(result.toolCallsUsed, 1)
  }
})
