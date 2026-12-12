import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient } from '@nessie/client-core'
import { executorT3ToolOperations } from '@nessie/schemas/t3-session'
import { T3FiniteReadMethodSchema } from '@nessie/schemas/t3-session/finite-read'
import { registerSiteAgentCapabilities } from '@nessie/site-agent-browser'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'
import { createT3FiniteReadTransport } from '../src/facades/executors/t3-session/finite-read'
import { createT3FiniteReadSiteAgentCapabilities } from '../src/facades/executors/t3-session/finite-read-site-agent'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const executorId = '11111111-1111-4111-8111-111111111111'
const environmentId = 'prostředí/原文'
const method = 'orchestration.getThreadTitles'
const origin = 'https://api.example'
const input = { executorId, environmentId, input: { threadIds: ['mcp:český/2', 'vlákno/原文'] } }
const projected = { content: [{ type: 'text', text: '{"kind":"result","original":"controlled projection"}' }],
  isError: false }
const fixture = () => {
  activateTeamContent({ apiOrigin: origin, userId: 'synthetic', organizationId: 'org', teamId: 'team' })
  const lifetime = new AbortController()
  const transport = createT3FiniteReadTransport(createApiClient({ baseUrl: origin, token: 'fixture' }), executorId)
  // Synthetic scope for consumer tests, not a real original-host readiness producer.
  const definitions = createT3FiniteReadSiteAgentCapabilities(transport,
    { executorId, environmentId, signal: lifetime.signal })
  const document = new EventTarget() as Document
  const dispose = registerSiteAgentCapabilities({ ownerDocument: document } as HTMLElement, definitions)
  const invoke = async (args: Record<string, unknown> = input, caller = new AbortController().signal) => {
    const name = executorT3ToolOperations().find(operation => operation.method === method)!.name
    const registered = siteAgentCapabilities(document)[0]!
    const definition = registered.definitions.find(tool => tool.name === name)!
    const result = await definition.execute(args, { signal: AbortSignal.any([caller, registered.signal]) })
    return result as Record<string, unknown>
  }
  return { definitions, invoke, dispose, lifetime }
}

test('registered finite tools reuse the canonical method boundary without adding writes or streams', () => {
  const f = fixture()
  try {
    const operations = executorT3ToolOperations()
    const methods = f.definitions.map(tool => operations.find(operation => operation.name === tool.name)!.method)
    assert.deepEqual(methods.sort(),
      [...T3FiniteReadMethodSchema.options].sort())
    assert.ok(f.definitions.every(tool => tool.annotations?.readOnlyHint === true))
    assert.equal(f.definitions.some(tool => tool.name.includes('vcs_listRefs')), false)
    assert.equal(f.definitions.some(tool => tool.name.includes('dispatchCommand')), false)
  } finally { f.dispose() }
})

test('registered read uses the real facade and original encoded inputs, IDs and order', async t => {
  const f = fixture()
  const calls: { url: string; init?: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return Response.json({ data: projected })
  })
  try {
    const result = await f.invoke()
    assert.equal(result.status, 'observed')
    assert.equal(result.source, 't3')
    assert.deepEqual(result.result, projected)
    assert.equal(calls[0]!.url, `${origin}/api/v1/executors/${executorId}/t3/finite-reads`)
    assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { environmentId, method, input: input.input })
    assert.equal(calls[0]!.init?.method, 'POST')
    assert.equal(calls[0]!.init?.signal?.aborted, false)
  } finally { f.dispose() }
})

test('wrong page identity, original input shape, receipt and authority arguments never reach HTTP', async t => {
  const f = fixture()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ data: projected }) })
  try {
    for (const args of [
      { ...input, executorId: '22222222-2222-4222-8222-222222222222' },
      { ...input, environmentId: 'other-environment' }, { ...input, input: { threadIds: 'not-an-array' } },
      ...['actor', 'token', 'connectionEpoch', 'catalogLeases', 'commandId', 'method']
        .map(key => ({ ...input, [key]: 'never-echo-private-input' })),
    ]) {
      const result = await f.invoke(args)
      assert.equal(result.status, 'unavailable')
      assert.equal(JSON.stringify(result).includes('never-echo-private-input'), false)
    }
    f.lifetime.abort()
    assert.equal((await f.invoke()).reason, 'page_retired')
    assert.equal(calls, 0)
  } finally { f.dispose() }
})

test('caller, host and selected-team retirement all suppress late read responses', async t => {
  for (const retire of ['caller', 'host', 'team'] as const) {
    const f = fixture()
    const caller = new AbortController()
    let finish!: (response: Response) => void
    let started!: () => void
    const sending = new Promise<void>(resolve => { started = resolve })
    let wireSignal: AbortSignal | null | undefined
    t.mock.method(globalThis, 'fetch', (_url, init?: RequestInit) => {
      wireSignal = init?.signal; started()
      return new Promise<Response>(resolve => { finish = resolve })
    })
    try {
      const pending = f.invoke(input, caller.signal)
      await sending
      if (retire === 'caller') caller.abort()
      else if (retire === 'host') f.lifetime.abort()
      else retireTeamContent()
      assert.equal(wireSignal?.aborted, true)
      finish(Response.json({ data: projected }))
      const result = await pending
      assert.equal(result.status, 'unavailable')
      assert.equal(result.result, undefined)
    } finally { f.dispose() }
  }
})

test('canonical denial stays unavailable and oversized projected output is never truncated', async t => {
  const f = fixture()
  let reply = { ...projected, isError: true }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: reply }))
  try {
    const denied = await f.invoke()
    assert.equal(denied.status, 'unavailable')
    assert.deepEqual(denied.result, reply)
    reply = { isError: false, content: [{ type: 'text', text: '字'.repeat(9_000) }] }
    const large = await f.invoke()
    assert.equal(large.reason, 'result_exceeds_page_limit')
    assert.equal(large.result, undefined)
  } finally { f.dispose() }
})

test('a failed read retries explicitly through fresh admission with the same original input', async t => {
  const f = fixture()
  const bodies: string[] = []
  t.mock.method(globalThis, 'fetch', async (_url, init?: RequestInit) => {
    bodies.push(String(init?.body))
    if (bodies.length === 1) throw new Error('PRIVATE TRANSPORT ERROR')
    return Response.json({ data: projected })
  })
  try {
    const first = await f.invoke()
    assert.equal(first.status, 'unavailable')
    assert.equal(first.retry, 'read_again')
    assert.equal(JSON.stringify(first).includes('PRIVATE'), false)
    assert.equal(bodies.length, 1)
    assert.equal((await f.invoke()).status, 'observed')
    assert.equal(bodies.length, 2)
    assert.equal(bodies[0], bodies[1])
  } finally { f.dispose() }
})

test('HTTP denial reveals neither private diagnostics nor a successful read', async t => {
  const f = fixture()
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    error: { code: 'SCOPE_ENTITLEMENT_DENIED', message: 'PRIVATE AUTHORITY DIAGNOSTIC' },
  }, { status: 403 }))
  try {
    const denied = await f.invoke()
    assert.equal(denied.status, 'unavailable')
    assert.equal(denied.reason, 'read_denied')
    assert.equal(denied.result, undefined)
    assert.equal(JSON.stringify(denied).includes('PRIVATE'), false)
  } finally { f.dispose() }
})
