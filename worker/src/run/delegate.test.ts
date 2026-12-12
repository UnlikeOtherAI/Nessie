import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  ToolCatalog,
  type InferenceResult,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'

import { runDelegate } from './delegate.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from './inline-worker-policy.js'
import { AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION, parseOrganizationId } from '@nessie/schemas'

import type { ToolAuthorizationDecision } from './execute/tool-authorization.js'
import type { McpToolset } from './mcp-toolset.js'
import { resolveAgentTools } from './tool-policy.js'
import type { IsolatedWorkerContext } from './execute/isolated-worker-context.js'
import { createLocalProgramRun, inspectLocalProgram } from './local-program-catalog.js'
import type { ExecutorToolset } from './executor-toolset.js'

/**
 * `delegate` is an ordinary builtin for agent runs (spec §9): the model can
 * only fan discovery out to sub-agents if it is actually advertised. These
 * tests pin the advertisement contract and the sub-agent's isolated toolset.
 */

const enabledBuiltinIds = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))

const advertisedToolNames = (
  toolPolicy: Record<string, boolean> | null,
  agentKind: 'personal_assistant' | 'shared',
): string[] => [...resolveAgentTools(
    enabledBuiltinIds,
    BUILTIN_TOOL_DEFINITIONS,
    toolPolicy,
    null,
    agentKind,
  ).allowedIds]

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
    entries: [],
    dispatch: emptyMcpView().dispatch,
    timeoutErrorFor: () => null,
  }) as unknown as McpToolset

const childCatalog = () => new ToolCatalog([{
  capabilityId: 'web', capabilityLabel: 'Web', capabilityBrief: 'Search web pages.',
  descriptor: webSearchDescriptor, summary: 'Search the web.',
}])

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

test('an inline local-program call keeps its executor deadline at the shared root boundary', async () => {
  const catalog = new ToolCatalog([])
  const timeouts: number[] = []
  const reach: Array<boolean | undefined> = []
  let dispatched = 0
  const executorToolset = {
    descriptors: [], handledNames: new Set(['executor_mcp_call']),
    timeoutMsFor: (name: string) => name === 'executor_mcp_call' ? 95_000 : undefined,
    timeoutErrorFor: () => null,
    mcpCatalog: async () => ({ tools: [{ name: 'get_tabs', description: 'List browser tabs.',
      inputSchema: { type: 'object', properties: {} } }] }),
    finishCatalogRead: async () => undefined,
  } as unknown as ExecutorToolset
  const localPrograms = await createLocalProgramRun({ catalog, toolset: executorToolset, selectedOperationIds: null })
  await inspectLocalProgram(catalog, executorToolset, localPrograms.calls, { server: 'kelpie' }, 'discovery')
  const [name] = localPrograms.calls.keys()
  assert.ok(name)
  catalog.execute({ action: 'load', operationIds: [name] })
  let turn = 0
  const result = await runDelegate({ task: 'List the browser tabs.' }, {
    catalog, localPrograms, executorToolset, mcpToolset: emptyMcpToolset(),
    authorizeSubAgentTool: allowAll, builtinNames: new Set(),
    executeBuiltinTool: async () => { throw new Error('unexpected builtin') },
    executeExecutorTool: async canonical => {
      assert.equal(canonical, 'executor_mcp_call')
      dispatched += 1
      return { inputSummary: '', success: true, output: 'No tabs.' }
    },
    wrapToolCall: async (_name, _args, work, activeMs, leavesNessie) => {
      timeouts.push(activeMs!)
      reach.push(leavesNessie)
      return work()
    },
    runInference: async () => ++turn === 1
      ? inferenceResult({ toolCalls: [{ toolCallId: 'tabs', toolName: name, arguments: {} }] })
      : inferenceResult({ outputText: 'No tabs.' }),
  })
  assert.equal(result.success, true)
  assert.equal(dispatched, 1)
  assert.deepEqual(timeouts, [95_000])
  assert.deepEqual(reach, [true], 'a computer program is a call that leaves Nessie')
})

test('a delegate sub-agent is never shown the delegate tool itself', async () => {
  const advertised: string[][] = []
  const prompts: ProviderMessage[][] = []
  const catalog = new ToolCatalog([{
    capabilityId: 'web', capabilityLabel: 'Web', capabilityBrief: 'Search web pages.',
    descriptor: webSearchDescriptor, summary: 'Search the web.',
  }, ...[...INLINE_WORKER_DENIED_TOOL_IDS].map((toolName) => ({
    capabilityId: 'agents', capabilityLabel: 'Agents', capabilityBrief: 'Agent work.',
    descriptor: { ...webSearchDescriptor, toolName }, summary: `Use ${toolName}.`,
  }))])
  const result = await runDelegate(
    { task: '  Najdi aktuální cenu, pls.\n', hint: '  zachovej tuto nápovědu\n' },
    {
      mcpToolset: emptyMcpToolset(),
      catalog,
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
      // The caller (execute/agent-loop.ts) filters `delegate` out of the
      // sub-agent's builtins; the sub-agent advertises exactly what it is given.
      builtinNames: new Set(['web_search']),
    },
  )

  assert.equal(result.success, true)
  assert.equal(prompts[0]?.find((message) => message.role === 'user')?.content,
    'Task:\n  Najdi aktuální cenu, pls.\n\n\nHint:   zachovej tuto nápovědu\n')
  assert.ok([...INLINE_WORKER_DENIED_TOOL_IDS].every((name) => !catalog.hasOperation(name)))
  assert.ok(advertised.length > 0)
  for (const names of advertised) {
    assert.deepEqual(names, ['tool_catalog'])
  }
  assert.match(
    String(prompts[0]?.find((message) => message.role === 'system')?.content),
    /call card_post with a secret block/,
  )
  assert.ok(String(prompts[0]?.find((message) => message.role === 'system')?.content)
    .includes(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION))
})

test('a sub-agent that calls delegate anyway is refused, not recursed', async () => {
  let turn = 0
  const result = await runDelegate(
    { task: 'Research competitors.', hint: 'web search' },
    {
      mcpToolset: emptyMcpToolset(),
      catalog: childCatalog(),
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
      builtinNames: new Set(['web_search']),
    },
  )

  assert.equal(result.success, true)
  assert.equal(result.output, 'Done.')
  assert.equal(turn, 2)
})

test('parent cancellation reaches the utility provider and prevents its returned tool calls', async () => {
  const controller = new AbortController()
  let dispatched = 0
  const result = await runDelegate({ task: 'Inspect the documentation.' }, {
    signal: controller.signal,
    mcpToolset: emptyMcpToolset(),
    catalog: childCatalog(),
    authorizeSubAgentTool: allowAll,
    builtinNames: new Set(['web_search']),
    executeBuiltinTool: async () => {
      dispatched += 1
      return { inputSummary: '', output: '', success: true }
    },
    runInference: async (_messages, _tools, captured) => {
      assert.ok(captured?.signal)
      controller.abort()
      return inferenceResult({ toolCalls: [{ toolCallId: 'late-call', toolName: 'web_search', arguments: {} }] })
    },
  })
  assert.equal(result.success, false)
  assert.equal(dispatched, 0)
})

test('inline budget accounting wraps a selected builtin before dispatch', async () => {
  const reach: Array<boolean | undefined> = []
  let dispatched = 0
  let metered = 0
  let turn = 0
  const result = await runDelegate({ task: 'Read the evidence.' }, {
    mcpToolset: emptyMcpToolset(),
    catalog: childCatalog(),
    authorizeSubAgentTool: allowAll,
    builtinNames: new Set(['web_search']),
    executeBuiltinTool: async () => {
      dispatched += 1
      return { inputSummary: '', output: 'Unexpected dispatch', success: true }
    },
    wrapToolCall: async (_name, _args, _work, _activeMs, leavesNessie) => {
      metered += 1
      reach.push(leavesNessie)
      throw new Error('The supervising job reached its shared tool-call limit.')
    },
    runInference: async () => {
      turn += 1
      if (turn === 1) return inferenceResult({ toolCalls: [{ toolCallId: 'load', toolName: 'tool_catalog',
        arguments: { action: 'load', operationIds: ['web_search'] } }] })
      if (turn === 2) return inferenceResult({ toolCalls: [{ toolCallId: 'budget-call', toolName: 'web_search',
        arguments: {} }] })
      return inferenceResult({ outputText: 'The job budget prevented this read.' })
    },
  })
  assert.equal(metered, 2)
  assert.deepEqual(reach, [false, false], 'the catalog and a builtin stay inside Nessie')
  assert.equal(dispatched, 0)
  assert.equal(result.toolCallsUsed, 2)
})

test('isolated worker retains full tool evidence and transmits its reference after truncation', async () => {
  const raw = 'začátek\n' + 'x'.repeat(40_000) + '\nkonec'
  const retained = new Map<string, string>()
  let admitted = 0
  let checkpoints = 0
  let turn = 0
  const workerContext = {
    controller: { prepare: async (messages: ProviderMessage[]) => messages,
      maintain: async (messages: ProviderMessage[]) => messages },
    resume: null, invocationSink: [],
    onCheckpoint: async () => { checkpoints += 1 },
    admitProviderContext: async (messages: ProviderMessage[]) => { admitted += 1; return messages },
    retainResult: async (id: string, result: { output: string }) => {
      retained.set(id, result.output)
      return { ...result, evidenceRef: `evidence:${id}` }
    },
    evidenceReceipt: async () => ({ runId: 'root', contextKey: 'inline:fixture',
      refs: ['evidence:large', 'evidence:read'], count: retained.size }),
    executeContextView: async () => ({ output: retained.get('large')!, success: true }),
    toolDescriptor: { toolName: 'context_view', description: 'Read isolated evidence.',
      inputSchema: { type: 'object', properties: {} } },
  } as unknown as IsolatedWorkerContext
  const result = await runDelegate({ task: 'Přečti úplný důkaz.' }, {
    workerContext, mcpToolset: emptyMcpToolset(), catalog: childCatalog(),
    authorizeSubAgentTool: allowAll, builtinNames: new Set(['web_search']),
    executeBuiltinTool: async () => ({ inputSummary: '', output: raw, success: true }),
    runInference: async messages => {
      turn += 1
      if (turn === 1) return inferenceResult({ toolCalls: [{ toolCallId: 'load', toolName: 'tool_catalog',
        arguments: { action: 'load', operationIds: ['web_search'] } }] })
      if (turn === 2) return inferenceResult({ toolCalls: [{ toolCallId: 'large', toolName: 'web_search', arguments: {} }] })
      const evidenceTurn = messages.find(message => message.role === 'tool' && message.toolCallId === 'large')
      assert.ok(String(evidenceTurn?.content).includes('[Retained evidence: evidence:large]'))
      assert.ok(String(evidenceTurn?.content).length < raw.length)
      if (turn === 3) return inferenceResult({ toolCalls: [{ toolCallId: 'read', toolName: 'context_view', arguments: {} }] })
      return inferenceResult({ outputText: 'Důkaz přečten.' })
    },
  })
  assert.equal(result.success, true)
  assert.deepEqual(result.workerEvidence?.refs, ['evidence:large', 'evidence:read'])
  assert.match(result.output, /workerEvidence/)
  assert.equal(retained.get('large'), raw)
  assert.equal(retained.get('read'), raw)
  assert.equal(admitted, 4)
  assert.ok(checkpoints > 0)
})
