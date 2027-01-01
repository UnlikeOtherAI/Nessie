import assert from 'node:assert/strict'
import test from 'node:test'
import { AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION } from '@nessie/schemas'

import {
  BUILTIN_TOOL_DEFINITIONS,
  CAPABILITY_USE_TOOL_ID,
  type BuiltinToolDefinition,
  type InferenceResult,
  type InvocationRecord,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'

import { createInlineWorkerExecutor } from './execute/inline-workers.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from './inline-worker-policy.js'
import { createRunToolCatalog } from './tool-catalog-adapter.js'
import type { McpToolset } from './mcp-toolset.js'

/**
 * Capability workers (docs/standards/generic-workers.md → "Capability
 * workers"), through the same inline executor the run uses: the group's whole
 * schema set reaches the worker, a second call continues its transcript, and
 * nothing a worker is shown lets it start another.
 */

const GROUP = 'hubspot-1'
const KEY = `capability:connected-apps:${GROUP}`

const entry = (index: number) => ({
  exposedName: `mcp_hubspot_${index}`, originalToolName: `op_${index}`, title: `op ${index}`,
  connectorLabel: 'HubSpot', description: `HubSpot operation ${index}.`,
  inputSchema: { type: 'object', properties: { body: { type: 'string', description: 'x'.repeat(1_500) } } },
  scopeType: 'team', scopeId: 'team-1', instanceId: GROUP,
})

const toolset = (count: number): McpToolset => ({
  entries: Array.from({ length: count }, (_, index) => entry(index)),
  dispatch: async (name: string) => ({ inputSummary: name, output: `${name} answered.`, success: true }),
  timeoutErrorFor: () => null,
}) as unknown as McpToolset

const invocation = (invocationId: string): InvocationRecord =>
  ({ invocationId, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }) as unknown as InvocationRecord

const reply = (over: Partial<InferenceResult>): InferenceResult => ({
  provider: 'openai' as InferenceResult['provider'], model: 'exact-parent', requestId: 'request',
  invocations: [], outputText: '', toolCalls: [], ...over,
})

type Request = { messages: ProviderMessage[]; tools: ToolSchemaDescriptor[] }

const RECEIPT = { runId: 'root', contextKey: 'inline:fixture', refs: [], count: 0 }
/** The worker's answer, after the receipt line every worker result opens with. */
const answer = (result: { output: string } | null): string => result?.output.split('\n').slice(1).join('\n') ?? ''

/** A durable working view the way the controller keeps one: what the last prepare admitted. */
const fakeWorkerContext = () => {
  let view: ProviderMessage[] | null = null
  return {
    controller: { prepare: async (messages: ProviderMessage[]) => { view = [...messages]; return messages },
      maintain: async (messages: ProviderMessage[]) => messages },
    resume: null, invocationSink: [] as InvocationRecord[], onCheckpoint: async () => undefined,
    admitProviderContext: async (messages: ProviderMessage[]) => messages,
    retainResult: async (_id: string, result: unknown) => result,
    evidenceReceipt: async () => RECEIPT,
    executeContextView: async () => ({ output: '', success: true }),
    toolDescriptor: { toolName: 'context_view', description: 'Evidence', inputSchema: { type: 'object' } },
    restoreView: async () => view && [...view],
  }
}

const harness = (input: {
  mcpToolset: McpToolset
  turns: Array<(request: Request) => InferenceResult>
  agentKind?: 'shared' | 'personal_assistant'
  definitions?: BuiltinToolDefinition[]
  contextWindowTokens?: number
}) => {
  const requests: Request[] = []
  const contextKeys: string[] = []
  const invocationSink: InvocationRecord[] = []
  const builtinCalls: string[] = []
  const execute = createInlineWorkerExecutor({
    agent: { agentKind: input.agentKind ?? 'shared' },
    channelId: 'channel', definitions: input.definitions ?? BUILTIN_TOOL_DEFINITIONS.filter(tool => tool.id === 'system_tool_feedback'), selectedOperationIds: null, invocationSink,
    authorize: () => async (_name: string, args: Record<string, unknown>) =>
      ({ decision: 'allow', executionArgs: args, toolActorContext: {} }),
    mcpToolset: input.mcpToolset,
    contextWindowTokens: input.contextWindowTokens,
    builtin: { execute: async (tool: string, _args: unknown, _actor: unknown, id: string) => {
      assert.equal(tool, 'system_tool_feedback'); builtinCalls.push(id)
      return { output: 'Reported.', success: true }
    } },
    wrapToolCall: async (_tool: string, _args: unknown, work: () => Promise<unknown>) => work(),
    createWorkerContext: async (key: string) => { contextKeys.push(key); return fakeWorkerContext() },
    inference: { runWorker: async (messages: ProviderMessage[], tools: ToolSchemaDescriptor[]) => {
      const request = { messages: structuredClone(messages), tools: structuredClone(tools) }
      requests.push(request)
      const turn = input.turns[requests.length - 1]
      assert.ok(turn, `unexpected inference ${requests.length}`)
      return turn(request)
    } },
  } as unknown as Parameters<typeof createInlineWorkerExecutor>[0])
  return { execute, requests, contextKeys, invocationSink, builtinCalls }
}

test('a capability worker is offered every schema of a group the main catalog cannot hold at once', async () => {
  const mcpToolset = toolset(45)
  // A 64k window gives the main catalog a 16k-token room; the group is larger.
  const main = createRunToolCatalog({ builtins: [], mcpToolset, executorDescriptors: [], contextWindowTokens: 64_000 })
  const load = main.execute({ action: 'load', capabilityId: 'connected-apps', groupId: GROUP })
  assert.equal(load.success, true, 'a full room loads what fits rather than refusing')
  assert.ok((JSON.parse(load.output).notLoaded as string[]).length > 0)

  const run = harness({ mcpToolset, turns: [() => reply({ outputText: 'Three invoices found.' })] })
  const result = await run.execute(CAPABILITY_USE_TOOL_ID,
    { capabilityId: 'connected-apps', groupId: GROUP, task: 'Najdi tři poslední faktury pro Acme, pls.' },
    undefined, 'outer-1')
  assert.equal(result?.success, true)
  assert.deepEqual(result?.workerEvidence, RECEIPT, 'the evidence receipt returns exactly as delegate\'s does')
  assert.equal(result?.output, `${JSON.stringify({ workerEvidence: RECEIPT })}\nThree invoices found.`)
  assert.deepEqual(run.contextKeys, [KEY])
  const [first] = run.requests
  assert.ok(first)
  for (const item of mcpToolset.entries) {
    const offered: ToolSchemaDescriptor | undefined = first.tools.find((tool) => tool.toolName === item.exposedName)
    assert.deepEqual(offered?.inputSchema, item.inputSchema, `${item.exposedName} arrives with its exact schema`)
  }
  assert.deepEqual(first.tools.map((tool) => tool.toolName).filter((name) => !name.startsWith('mcp_')).sort(),
    ['context_view', 'system_tool_feedback', 'tool_catalog'])
  assert.equal(first.messages[0]?.role, 'system')
  assert.match(String(first.messages[0]?.content), /HubSpot \(team team-1\)/)
  assert.match(String(first.messages[0]?.content), /already loaded/)
  assert.match(String(first.messages[0]?.content), /system_tool_feedback/)
  assert.ok(String(first.messages[0]?.content).includes(AGENT_IDENTIFIER_PRESENTATION_INSTRUCTION))
  // Product awareness adds system turns around the transcript; the task is the first user turn.
  const task = first.messages.find((message) => message.role === 'user')
  assert.equal(task?.content, 'Task:\nNajdi tři poslední faktury pro Acme, pls.')
})

test('a second call for the same group continues the same transcript with one new task turn', async () => {
  const run = harness({ mcpToolset: toolset(4), turns: [
    () => reply({ invocations: [invocation('first-a')],
      toolCalls: [{ toolCallId: 'inner-1', toolName: 'mcp_hubspot_2', arguments: { query: 'Acme' } }] }),
    () => reply({ invocations: [invocation('first-b')], outputText: 'Invoices 7, 8 and 9.' }),
    () => reply({ invocations: [invocation('second')], outputText: 'Totals: 10, 20 and 30.' }),
  ] })
  const args = { capabilityId: 'connected-apps', groupId: GROUP }
  const first = await run.execute(CAPABILITY_USE_TOOL_ID, { ...args, task: 'Find the latest invoices.' },
    undefined, 'outer-1')
  assert.equal(answer(first), 'Invoices 7, 8 and 9.')
  const second = await run.execute(CAPABILITY_USE_TOOL_ID,
    { ...args, task: 'And their totals?', context: 'Amounts in EUR.' }, undefined, 'outer-2')
  assert.equal(answer(second), 'Totals: 10, 20 and 30.')

  assert.deepEqual(run.contextKeys, [KEY], 'one worker context for the run, not one per call')
  // Each request ends with the product-access system turn, which is not part
  // of the worker's transcript; the prefix the host reuses is everything before it.
  const transcript = (messages: readonly ProviderMessage[]): ProviderMessage[] =>
    messages.at(-1)?.role === 'system' ? messages.slice(0, -1) : [...messages]
  const lastOfFirst = transcript(run.requests[1]!.messages)
  const firstOfSecond = transcript(run.requests[2]!.messages)
  assert.deepEqual(firstOfSecond.slice(0, lastOfFirst.length), lastOfFirst, 'the exact prefix is reused')
  assert.deepEqual(firstOfSecond.slice(lastOfFirst.length), [
    { role: 'assistant', content: 'Invoices 7, 8 and 9.' },
    { role: 'user', content: 'Task:\nAnd their totals?\n\nContext:\nAmounts in EUR.' },
  ])
  assert.deepEqual(run.requests[2]!.tools, run.requests[0]!.tools, 'the same schemas, so the same prefix')
  assert.deepEqual(run.invocationSink.map((row) => row.invocationId), ['first-a', 'first-b', 'second'],
    'each call meters its own inference once')
})

test('no worker can start a capability worker, a delegate or a history lookup', async () => {
  assert.ok(INLINE_WORKER_DENIED_TOOL_IDS.has(CAPABILITY_USE_TOOL_ID))
  const nested = { toolCallId: 'nested', toolName: CAPABILITY_USE_TOOL_ID,
    arguments: { capabilityId: 'connected-apps', groupId: GROUP, task: 'Go deeper.' } }
  const refusal = (request: Request) => {
    assert.ok(request.tools.every((tool) => !INLINE_WORKER_DENIED_TOOL_IDS.has(tool.toolName)))
    const answer = request.messages.find((message) => message.role === 'tool')
    assert.equal(answer?.content, 'Nested delegation is not allowed inside a sub-agent.')
    return reply({ outputText: 'Done without nesting.' })
  }
  for (const [name, args] of [
    [CAPABILITY_USE_TOOL_ID, { capabilityId: 'connected-apps', groupId: GROUP, task: 'Read invoices.' }],
    ['delegate', { task: 'Read invoices.' }],
  ] as const) {
    const run = harness({ mcpToolset: toolset(2), definitions: BUILTIN_TOOL_DEFINITIONS,
      turns: [() => reply({ toolCalls: [nested] }), refusal] })
    const result = await run.execute(name, { ...args }, undefined, 'outer')
    assert.equal(answer(result), 'Done without nesting.', name)
    assert.equal(run.contextKeys.length, 1, `${name} started no second worker`)
  }
})

test('a group larger than the worker\'s room starts with what fits and loads the rest on demand', async () => {
  // A 64k window gives a capability worker half of it: a 32k-token room, smaller than this group.
  const run = harness({ mcpToolset: toolset(100), contextWindowTokens: 64_000,
    turns: [() => reply({ outputText: 'Read what was needed.' })] })
  const result = await run.execute(CAPABILITY_USE_TOOL_ID,
    { capabilityId: 'connected-apps', groupId: GROUP, task: 'Přečti všechno, co jde.' }, undefined, 'outer')
  assert.equal(result?.success, true, 'never refused for the group\'s size')
  assert.deepEqual(run.contextKeys, [KEY])
  const [first] = run.requests
  assert.ok(first)
  const offered = first.tools.filter((tool) => tool.toolName.startsWith('mcp_hubspot_')).length
  assert.ok(offered > 0 && offered < 100, `the room holds part of the group (${offered} of 100)`)
  assert.ok(first.tools.some((tool) => tool.toolName === 'context_view'), 'its context tool is loaded first')
  assert.match(String(first.messages[0]?.content), /Load any other with tool_catalog when you need it/)
  assert.doesNotMatch(String(first.messages[0]?.content), /without loading or releasing anything/)

  const unknown = await run.execute(CAPABILITY_USE_TOOL_ID,
    { capabilityId: 'connected-apps', groupId: 'missing', task: 'Read.' }, undefined, 'outer')
  assert.match(unknown?.output ?? '', /has no available group missing/)
  assert.equal(unknown?.correctable, true)
})

test('capability feedback calls retain each outer call identity in a reused session', async () => {
  const report = () => reply({ toolCalls: [{ toolCallId: 'call-1', toolName: 'system_tool_feedback', arguments: {} }] })
  const run = harness({ mcpToolset: toolset(1), turns: [report, () => reply({outputText: 'Done.'}),
    report, () => reply({outputText: 'Done again.'})] })
  const args = {capabilityId: 'connected-apps', groupId: GROUP, task: 'Inspect the procedure.'}
  await run.execute(CAPABILITY_USE_TOOL_ID, args, undefined, 'outer-1')
  await run.execute(CAPABILITY_USE_TOOL_ID, args, undefined, 'outer-2')
  assert.deepEqual(run.builtinCalls, ['outer-1:call-1', 'outer-2:call-1'])
})

test('conversation capability includes the intrinsic feedback schema exactly once', async () => {
  const run = harness({mcpToolset: toolset(0), turns: [(request) => {
    assert.equal(request.tools.filter(tool => tool.toolName === 'system_tool_feedback').length, 1)
    return reply({outputText: 'Done.'})
  }]})
  const result = await run.execute(CAPABILITY_USE_TOOL_ID, {capabilityId: 'conversation', task: 'Report procedure.'},
    undefined, 'outer')
  assert.equal(result?.success, true)
})

test('the lead keeps delegated ticket reads on its own turn without paying for a denied batch', async () => {
  const definitions = BUILTIN_TOOL_DEFINITIONS.filter(tool => ['ticket_read', 'ticket_evals_read'].includes(tool.id))
  assert.equal(definitions.length, 2)
  const args = { capabilityId: 'projects', task: 'Zkontroluj výsledky ověření.' }
  const shared = harness({ mcpToolset: toolset(0), definitions, turns: [] })
  const refused = await shared.execute(CAPABILITY_USE_TOOL_ID, args, undefined, 'outer')
  assert.equal(refused?.success, false)
  assert.match(refused?.output ?? '', /main turn/)
  assert.equal(shared.requests.length, 0)
  assert.deepEqual(shared.contextKeys, [])
  const pa = harness({ agentKind: 'personal_assistant', mcpToolset: toolset(0), definitions,
    turns: [() => reply({ outputText: 'Checked.' })] })
  await pa.execute(CAPABILITY_USE_TOOL_ID, args, undefined, 'outer')
  for (const tool of definitions) assert.ok(pa.requests[0]!.tools.some(item => item.toolName === tool.id))
})

test('mixed worker catalogs keep ordinary tools and exclude requester and identity grants', async () => {
  const ticket = BUILTIN_TOOL_DEFINITIONS.find(tool => tool.id === 'ticket_read')!
  const definitions = [
    { ...ticket, id: 'ordinary_read', personalAssistantOnly: false, projectDelegatedOnly: false },
    { ...ticket, id: 'live_read', requiresLiveRequester: true, personalAssistantOnly: false },
    { ...ticket, id: 'identity_read', identityDelegatedOnly: true },
    ticket,
  ]
  for (const agentKind of ['shared', 'personal_assistant'] as const) {
    const run = harness({ agentKind, mcpToolset: toolset(0), definitions,
      turns: [() => reply({ outputText: 'Checked.' })] })
    await run.execute(CAPABILITY_USE_TOOL_ID, { capabilityId: 'projects', task: 'Read evidence.' }, undefined, 'outer')
    const names = run.requests[0]!.tools.map(tool => tool.toolName)
    assert.ok(names.includes('ordinary_read'))
    assert.equal(names.includes('ticket_read'), agentKind === 'personal_assistant')
    assert.ok(!names.includes('identity_read') && !names.includes('live_read'))
  }
})
