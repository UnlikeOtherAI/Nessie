import assert from 'node:assert/strict'
import test from 'node:test'
import { T3FiniteReadBodySchema, T3FiniteReadMethodSchema, T3FiniteReadResultSchema, t3FiniteReadPath,
  type T3FiniteReadBody } from '../t3-session/finite-read.js'

const body: T3FiniteReadBody = { environmentId: 'prostředí/原文',
  method: 'orchestration.getThreadTitles', input: { threadIds: ['mcp:český/2', 'vlákno/原文'] } }

test('finite browser contract preserves original method input and identity order', () => {
  assert.deepEqual(T3FiniteReadBodySchema.parse(body), body)
  assert.equal(T3FiniteReadMethodSchema.parse('orchestration.getOlderSettledThreads'),
    'orchestration.getOlderSettledThreads')
  assert.equal(t3FiniteReadPath('11111111-1111-4111-8111-111111111111'),
    '/api/v1/executors/11111111-1111-4111-8111-111111111111/t3/finite-reads')
  assert.throws(() => t3FiniteReadPath('../other'))
})

test('browser boundary rejects commands, conditional refresh, streams and injected authority', () => {
  for (const method of ['orchestration.dispatchCommand', 'orchestration.subscribeThread', 'vcs.listRefs',
    'projects.readFile', 'http']) {
    assert.equal(T3FiniteReadBodySchema.safeParse({ ...body, method }).success, false)
  }
  for (const field of ['actor', 'scopes', 'token', 'connectionEpoch', 'runtimeGeneration', 'commandId',
    'executorId', 'signature', 'catalogLeases', 'providerSessionId']) {
    assert.equal(T3FiniteReadBodySchema.safeParse({ ...body, [field]: 'caller-supplied' }).success, false)
  }
  assert.equal(T3FiniteReadBodySchema.safeParse({ ...body, environmentId: '字'.repeat(100) }).success, false)
})

test('finite result contract bounds UTF-8 output and cannot carry a resource or authority descriptor', () => {
  assert.equal(T3FiniteReadResultSchema.safeParse({ isError: false,
    content: [{ type: 'text', text: '字'.repeat(50_000) }] }).success, false)
  assert.equal(T3FiniteReadResultSchema.safeParse({ isError: false,
    content: [{ type: 'resource', uri: 'secret://reference' }] }).success, false)
  assert.equal(T3FiniteReadResultSchema.safeParse({ isError: false,
    content: [], catalogLeases: [] }).success, false)
})
