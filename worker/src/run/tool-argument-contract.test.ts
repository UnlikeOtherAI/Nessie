import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { ToolCircuitBreaker } from './circuit-breaker.js'
import { buildExecutorToolset } from './executor-toolset.js'
import { executeToolBatch } from './tool-batch.js'
import { coerceToolArgumentsToSchema, ToolArgumentShapeError } from './tool-argument-coercion.js'
import { executeBuiltinTool, type BuiltinToolDependencies } from './tools.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const context = {
  get prisma() { return assert.fail('invalid input must not read, mutate, resolve credentials or send') },
} as unknown as BuiltinToolRuntimeContext

const malformedArguments: unknown[] = [
  null, undefined, true, 12, [], ['step'], '', 'null', 'false', '12', '[]', '"text"', '{', '{"limit":',
]

test('malformed whole-call arguments never become a no-argument builtin invocation', async () => {
  let resolved = 0
  let dispatched = 0
  const dependencies: BuiltinToolDependencies = {
    dashboard: {
      resolveServices: async () => { resolved += 1; return {} as never },
      runTool: async () => {
        dispatched += 1
        return { inputSummary: 'list', outputPreview: 'listed', toolName: 'dashboard_list' }
      },
    },
  }
  for (const args of malformedArguments) {
    const result = await executeBuiltinTool('dashboard_list', args as never, context, dependencies)
    assert.equal(result.success, false, JSON.stringify(args))
    assert.equal(result.failureKind, 'invalid_arguments')
    assert.equal(result.correctable, true)
    assert.equal(result.inputSummary, '{}', 'do not echo malformed raw input into the failure')
  }
  assert.deepEqual({ resolved, dispatched }, { resolved: 0, dispatched: 0 })
  for (const args of [{}, '{}']) {
    const result = await executeBuiltinTool('dashboard_list', args as never,
      { prisma: {} } as BuiltinToolRuntimeContext, dependencies)
    assert.equal(result.success, true)
    assert.equal(result.output, 'listed')
  }
  assert.deepEqual({ resolved, dispatched }, { resolved: 2, dispatched: 2 })
})

test('a completed empty object and encoded object keep their existing dispatch meaning', async () => {
  for (const args of [{}, '{}', ' { "kind": "space", "id": "saved-space", "name": "Saved" } ']) {
    const result = await executeBuiltinTool('nessie_link', args as never, context)
    if (typeof args === 'string' && args.includes('saved-space')) {
      assert.equal(result.success, true)
      assert.equal(result.output, '[Saved](/knowledge-base/spaces/saved-space)')
    } else {
      assert.equal(result.success, false, 'the object reaches the ordinary required-field check')
      assert.match(result.output, /name is required/)
      assert.equal(result.failureKind, undefined)
    }
  }
})

test('coercion refuses nonobjects but preserves schema-directed nested values and extra keys', () => {
  const schema = { type: 'object', properties: { limit: { type: 'integer' }, steps: { type: 'array' } } }
  for (const args of malformedArguments) {
    assert.throws(() => coerceToolArgumentsToSchema(schema, args as never), ToolArgumentShapeError)
  }
  assert.deepEqual(coerceToolArgumentsToSchema(schema, {
    limit: '2', steps: '[{"title":"Check the list"}]', extra: { recipient: 'fictional@example.test' },
  }), { limit: 2, steps: [{ title: 'Check the list' }], extra: { recipient: 'fictional@example.test' } })
})

test('the executor dispatch boundary refuses malformed input before creating a command', async () => {
  const prisma = {
    executorBinding: { findMany: async () => [{
      id: '00000000-0000-4000-8000-000000000004', operationKey: 'sandbox.stop',
    }] },
    toolRegistryEntry: {
      deleteMany: async () => ({ count: 0 }),
      upsert: async () => ({ id: 'executor.sandbox.stop' }),
    },
    get $transaction() { return assert.fail('invalid input must not create or enqueue a command') },
  } as unknown as PrismaClient
  const toolset = await buildExecutorToolset(prisma, {
    agentId: '00000000-0000-4000-8000-000000000002', agentToolPolicy: { 'executor.sandbox.stop': true },
    encryptionSecret: 'synthetic-fixture-secret', hostOutput: null,
    organizationId: '00000000-0000-4000-8000-000000000001', runId: '00000000-0000-4000-8000-000000000003',
  })
  assert.ok(toolset.handledNames.has('executor_sandbox_stop'))
  for (const args of malformedArguments) {
    const result = await toolset.dispatch('executor_sandbox_stop', args as never, 'malformed')
    assert.equal(result.success, false)
    assert.equal(result.correctable, true)
    assert.equal(result.failureKind, 'invalid_arguments')
  }
})

test('strict list schemas reject unknown keys and invalid limits before touching any resource', async () => {
  for (const [name, maximum] of [
    ['clients_list', 100], ['social_comments_list', 50], ['newsletter_campaign_list', 100],
  ] as const) {
    for (const args of [
      { recipient: 'unrequested@example.test' }, { limit: 1.5 }, { limit: 0 }, { limit: maximum + 1 },
    ]) {
      const result = await executeBuiltinTool(name, args, context)
      assert.equal(result.success, false, `${name}: ${JSON.stringify(args)}`)
      assert.equal(result.failureKind, 'invalid_arguments')
    }
  }
})

test('a permissive formatting tool retains its unknown-key contract without executing that value', async () => {
  const result = await executeBuiltinTool('nessie_link', {
    kind: 'space', id: 'saved-space', name: 'Saved',
    _raw: 'an application-defined extra key is not a transport verdict',
    proposal: { tool: 'clients_reply', recipient: 'unrequested@example.test' },
  }, context)
  assert.equal(result.success, true)
  assert.equal(result.output, '[Saved](/knowledge-base/spaces/saved-space)')
})

test('malformed writes fail before sends, hides, recipient access or campaign mutations', async () => {
  for (const [name, args] of [
    ['clients_reply', { text: 'An unrequested reply', to: 'unrequested@example.test' }],
    ['social_comment_reply', { commentId: [], text: 'An unrequested reply' }],
    ['social_comment_hide', { commentId: 'fictional-comment', hidden: 'maybe' }],
    ['newsletter_campaign_update', { campaignId: 'not-a-campaign-id', subject: 'Unrequested change' }],
    ['newsletter_recipients_read', { campaignId: 'not-a-campaign-id' }],
  ] as const) {
    const result = await executeBuiltinTool(name, args, context)
    assert.equal(result.success, false, name)
    assert.equal(result.failureKind, 'invalid_arguments', name)
  }
})

test('a correct first choice does not hide a trailing invalid action in batch results', async () => {
  const finished: Array<{ name: string; success: boolean }> = []
  const batch = await executeToolBatch({
    callbacks: {
      onToolCallStart: async () => undefined,
      onToolCallEnd: async (name, _args, _output, _duration, success) => { finished.push({ name, success }) },
    },
    circuitBreaker: new ToolCircuitBreaker(),
    executeTool: (name, args) => executeBuiltinTool(name, args, context),
    signatureCounts: new Map(),
    toolCalls: [
      { toolCallId: 'first', toolName: 'nessie_link', arguments: { kind: 'space', id: 'saved-space', name: 'Saved' } },
      { toolCallId: 'trailing', toolName: 'clients_reply', arguments: { text: 'Unrequested', recipient: 'someone' } },
    ],
  })
  assert.deepEqual(batch.results.map(({ toolCallId, toolName, success }) => ({ toolCallId, toolName, success })), [
    { toolCallId: 'first', toolName: 'nessie_link', success: true },
    { toolCallId: 'trailing', toolName: 'clients_reply', success: false },
  ])
  assert.equal(finished.length, 2)
  assert.ok(finished.some(result => result.name === 'nessie_link' && result.success))
  assert.ok(finished.some(result => result.name === 'clients_reply' && !result.success))
  assert.equal(batch.deliveredToConversation, false)
})
