import assert from 'node:assert/strict'
import test from 'node:test'

import { McpClientManager, type McpConnectionId } from '../src/index.js'
import { normaliseCallResult } from '../src/results.js'
import { FAKE_TASK, startStatelessFake, type StatelessFake } from './stateless-fake-server.js'

/**
 * The client against a stateless 2026-07-28 server (DeepCRM's shape): MRTR
 * answers and their continuation, `Tool._meta`, Tasks, and the headers and
 * `_meta` such a server requires on every request.
 */

const withFake = async (
  body: (fake: StatelessFake, mgr: McpClientManager, id: McpConnectionId) => Promise<void>,
  statelessMcp = true,
): Promise<void> => {
  const fake = await startStatelessFake()
  const mgr = new McpClientManager()
  try {
    const id = await mgr.open({
      transport: 'http',
      url: fake.url,
      fetchImpl: globalThis.fetch,
      ...(statelessMcp ? { statelessMcp: true } : {}),
    })
    await body(fake, mgr, id)
    await mgr.close(id)
  } finally {
    await mgr.closeAll()
    await fake.close()
  }
}

const requestsFor = (fake: StatelessFake, method: string) =>
  fake.requests.filter((request) => request.body.method === method)

test('normaliseCallResult keeps the MRTR fields when present and omits them when absent', () => {
  const plain = normaliseCallResult({ content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true } })
  assert.deepEqual(plain, { isError: false, content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true } })
  for (const key of ['resultType', 'inputRequests', 'requestState']) assert.equal(key in plain, false, key)

  const interim = normaliseCallResult({
    content: [],
    resultType: 'input_required',
    inputRequests: {
      confirm: { method: 'elicitation/create', params: { message: 'Proceed?' } },
      other: { method: 'sampling/createMessage', params: {} },
      bare: 'not a request',
    },
    requestState: 'blob',
  })
  assert.equal(interim.resultType, 'input_required')
  assert.deepEqual(interim.inputRequests, {
    confirm: { method: 'elicitation/create', params: { message: 'Proceed?' } },
  })
  assert.equal(interim.requestState, 'blob')

  // An unknown result type or an empty state is not something to act on.
  const odd = normaliseCallResult({ content: [], resultType: 'streaming', requestState: '' })
  assert.equal('resultType' in odd, false)
  assert.equal('requestState' in odd, false)
})

test('an input_required answer reaches the caller, and its continuation rides beside the arguments', async () => {
  await withFake(async (fake, mgr, id) => {
    const interim = await mgr.callTool(id, 'crm_merge_records', { survivor_id: 'rec_a' })
    assert.equal(interim.isError, false)
    assert.equal(interim.resultType, 'input_required')
    assert.equal(interim.requestState, 'sealed-state-1')
    assert.deepEqual(Object.keys(interim.inputRequests ?? {}), ['approval'])
    assert.equal(interim.inputRequests?.approval?.params.message, 'Approve merging B into A?')

    const inputResponses = { approval: { action: 'accept', content: { approved: true, note: 'ok' } } }
    const final = await mgr.callTool(id, 'crm_merge_records', { survivor_id: 'rec_a' }, {
      continuation: { inputResponses, requestState: 'sealed-state-1' },
    })
    assert.equal(final.resultType, 'complete')
    assert.equal('inputRequests' in final, false)
    assert.equal('requestState' in final, false)

    const [, continuation] = requestsFor(fake, 'tools/call')
    assert.ok(continuation)
    const params = continuation.body.params ?? {}
    assert.deepEqual(params.arguments, { survivor_id: 'rec_a' }, 'the arguments are exactly the tool arguments')
    assert.deepEqual(params.inputResponses, inputResponses)
    assert.equal(params.requestState, 'sealed-state-1')
    assert.deepEqual(final.structuredContent, { arguments: { survivor_id: 'rec_a' }, inputResponses })
  })
})

test('listTools copies Tool._meta to meta, and the list carries its own _meta', async () => {
  await withFake(async (_fake, mgr, id) => {
    const tools = await mgr.listTools(id)
    const get = tools.find((tool) => tool.name === 'crm_record_get')
    assert.deepEqual(get?.meta, {
      'live.deepcrm/group': { id: 'records', label: 'Records', order: 2 },
      'live.deepcrm/access': 'standard',
    })
    assert.equal('meta' in (tools.find((tool) => tool.name === 'crm_merge_records') ?? {}), false)

    const listed = await mgr.listToolsWithMeta(id)
    assert.equal(listed.meta?.['live.deepcrm/etag'], 'build-7')
    assert.deepEqual(listed.tools.map((tool) => tool.name), ['crm_record_get', 'crm_merge_records'])
  })
})

test('a stateless connection declares elicitation and carries the stateless _meta, Mcp-Method and Mcp-Name', async () => {
  await withFake(async (fake, mgr, id) => {
    await mgr.listToolsWithMeta(id)
    const profile = { version: '1.0', messages: ['createSurface'] }
    await mgr.callTool(id, 'crm_record_get', { id: 'rec_1' }, { meta: { 'nessie.works/a2ui': profile } })
    await mgr.readResource(id, 'crm://help/filtering')
    await mgr.getPrompt(id, 'qualify-lead')

    const [initialize] = requestsFor(fake, 'initialize')
    assert.deepEqual(initialize?.body.params?.capabilities, { elicitation: {} })

    const requests = fake.requests.filter((request) => request.body.id !== undefined)
    assert.deepEqual(
      requests.map((request) => request.body.method),
      ['initialize', 'tools/list', 'tools/call', 'resources/read', 'prompts/get'],
    )
    for (const request of requests) {
      const meta = request.body.params?._meta as Record<string, unknown> | undefined
      assert.equal(meta?.['io.modelcontextprotocol/protocolVersion'], '2026-07-28', request.body.method)
      assert.deepEqual(meta?.['io.modelcontextprotocol/clientCapabilities'], { elicitation: {} })
      assert.equal(request.headers['mcp-method'], request.body.method)
    }
    const named = Object.fromEntries(requests.map((request) => [request.body.method, request.headers['mcp-name']]))
    assert.deepEqual(named, {
      'initialize': undefined,
      'tools/list': undefined,
      'tools/call': 'crm_record_get',
      'resources/read': 'crm://help/filtering',
      'prompts/get': 'qualify-lead',
    })
    // The arguments stay the tool's own: nothing is stamped inside them.
    const [call] = requestsFor(fake, 'tools/call')
    assert.deepEqual(call?.body.params?.arguments, { id: 'rec_1' })
    const meta = call?.body.params?._meta as Record<string, unknown>
    assert.deepEqual(meta['nessie.works/a2ui'], profile)

    const [initialized] = requestsFor(fake, 'notifications/initialized')
    assert.equal(initialized?.headers['mcp-method'], 'notifications/initialized')
  })
})

test('a connection that did not opt in sends none of it: no capability, no _meta, no Mcp-* header', async () => {
  // Every connector but DeepCRM: a stateful server that elicits mid-call must
  // not be told this client can answer, and what it receives is unchanged.
  await withFake(async (fake, mgr, id) => {
    await mgr.listToolsWithMeta(id)
    await mgr.callTool(id, 'crm_record_get', { id: 'rec_1' })
    await mgr.readResource(id, 'crm://help/filtering')
    await mgr.getPrompt(id, 'qualify-lead')
    await mgr.getTask(id, 'task-1')

    const [initialize] = requestsFor(fake, 'initialize')
    assert.deepEqual(initialize?.body.params?.capabilities, {})
    assert.ok(fake.requests.length >= 6)
    for (const request of fake.requests) {
      assert.equal(request.body.params?._meta, undefined, request.body.method)
      // The SDK's own `mcp-protocol-version` is the one Mcp header a plain client sends.
      const stamped = Object.keys(request.headers)
        .filter((name) => name.startsWith('mcp-') && name !== 'mcp-protocol-version')
      assert.deepEqual(stamped, [], request.body.method)
    }
    const [call] = requestsFor(fake, 'tools/call')
    assert.deepEqual(call?.body.params, { name: 'crm_record_get', arguments: { id: 'rec_1' } })
  }, false)
})

test('getTask, getTaskResult and cancelTask round-trip a Task the server started', async () => {
  await withFake(async (fake, mgr, id) => {
    const started = await mgr.callTool(id, 'crm_export', { object_type: 'person' })
    assert.deepEqual(started.structuredContent, { task: FAKE_TASK })

    assert.deepEqual(await mgr.getTask(id, 'task-9'), { ...FAKE_TASK, taskId: 'task-9' })
    const result = await mgr.getTaskResult(id, 'task-9')
    assert.equal(result.resultType, 'complete')
    assert.deepEqual(result.structuredContent, { rows: 3 })
    const cancelled = await mgr.cancelTask(id, 'task-9')
    assert.equal(cancelled.status, 'cancelled')

    for (const method of ['tasks/get', 'tasks/result', 'tasks/cancel']) {
      const [request] = requestsFor(fake, method)
      assert.equal(request?.body.params?.taskId, 'task-9', method)
      assert.equal(request?.headers['mcp-method'], method)
    }
  })
})

test('resources/read and prompts/get come back normalised', async () => {
  await withFake(async (_fake, mgr, id) => {
    const resource = await mgr.readResource(id, 'crm://help/filtering')
    assert.deepEqual(resource.contents, [{ uri: 'crm://help/filtering', mimeType: 'text/markdown', text: '# Filtering' }])
    assert.equal(resource.meta?.['live.deepcrm/etag'], 'help-1')
    const prompt = await mgr.getPrompt(id, 'qualify-lead', { lead: 'rec_1' })
    assert.equal(prompt.description, 'Qualify a lead.')
    assert.equal(prompt.messages.length, 1)
  })
})
