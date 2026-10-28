import assert from 'node:assert/strict'
import test from 'node:test'
import { registerToolGroupEvaluationWebMcp } from '../src/lib/tool-group-evaluation-webmcp'
import { createToolGroupEvaluationTransport } from '../src/facades/inference-models/tool-group-evaluation'

type Definition = { name: string; inputSchema: { additionalProperties?: boolean };
  annotations: { readOnlyHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown> }

test('native evaluation tools use the normal injected transport, signal their spend, and retire with the page', async () => {
  const registered: Array<{ definition: Definition; signal: AbortSignal }> = []
  const calls: Array<{ method: string; input?: unknown }> = []
  const document = { modelContext: { registerTool: async (definition: Definition, options: { signal: AbortSignal }) => {
    registered.push({ definition, signal: options.signal })
  } } } as unknown as Document
  const dispose = await registerToolGroupEvaluationWebMcp(document, {
    manifest: async () => { calls.push({ method: 'manifest' }); return { mode: 'PLAN_ONLY' } },
    run: async input => { calls.push({ method: 'run', input }); return { state: 'running_or_unknown' } },
    read: async input => { calls.push({ method: 'read', input }); return { state: 'completed' } },
  })
  assert.deepEqual(registered.map(row => row.definition.name), [
    'tool_group_evaluation_manifest', 'tool_group_evaluation_trial', 'tool_group_evaluation_result',
  ])
  assert.ok(registered.every(row => row.definition.inputSchema.additionalProperties === false))
  assert.deepEqual(registered.map(row => row.definition.annotations.readOnlyHint), [true, false, true])
  const options = { signal: new AbortController().signal }
  assert.deepEqual(await registered[0]!.definition.execute({}, options), { mode: 'PLAN_ONLY' })
  assert.throws(() => registered[0]!.definition.execute({ messages: [] }, options))
  assert.deepEqual(calls, [{ method: 'manifest' }])
  dispose()
  assert.ok(registered.every(row => row.signal.aborted))
  assert.throws(() => registered[1]!.definition.execute({}, options), /expired/)
  assert.equal(calls.length, 1)
})

test('a browser without native WebMCP gets no substitute API or invisible side effect', async () => {
  const document = {} as Document
  const unavailable = async () => { throw new Error('Must not dispatch') }
  const dispose = await registerToolGroupEvaluationWebMcp(document, {
    manifest: unavailable, run: unavailable, read: unavailable,
  })
  dispose()
  assert.equal('modelContext' in document, false)
})

test('native callbacks use only fixed relative routes through the current session client and strict selectors', async () => {
  const selector = { bankHash: 'a'.repeat(64), caseId: 'fixture', variantId: 'cs-informal',
    modelPreset: 'qwen3.8-27b', repeat: 1, trialId: '72833e99-f747-5c7f-8d68-3c7a289a25d7' }
  const record = { selector, state: 'completed', sourceRevision: null, startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(), journal: [], result: null, failureCode: null,
    meteringStatus: 'not_recorded', invocationIds: [], usageEventIds: [] }
  const calls: Array<{ method: string; path: string; body?: unknown }> = []
  const transport = createToolGroupEvaluationTransport({
    get: (async (path: string) => { calls.push({ method: 'GET', path }); return record }) as never,
    post: (async (path: string, body: unknown) => { calls.push({ method: 'POST', path, body }); return record }) as never,
  })
  await transport.manifest()
  await transport.run(selector)
  await transport.read({ trialId: selector.trialId })
  assert.deepEqual(calls, [
    { method: 'GET', path: '/api/inference/tool-group-evaluations/manifest' },
    { method: 'POST', path: '/api/inference/tool-group-evaluations/trials', body: selector },
    { method: 'GET', path: `/api/inference/tool-group-evaluations/trials/${selector.trialId}` },
  ])
  await assert.rejects(transport.run({ ...selector, messages: [] }))
  await assert.rejects(transport.run({ ...selector, teamId: 'another-team', executionId: 'caller-owned' }))
  await assert.rejects(transport.read({ trialId: 'https://other.example' }))
  assert.equal(calls.length, 3)
})
