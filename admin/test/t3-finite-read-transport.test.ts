import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient } from '@nessie/client-core'
import type { T3FiniteReadBody } from '@nessie/schemas/t3-session/finite-read'
import { createT3FiniteReadTransport } from '../src/facades/executors/t3-session/finite-read'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const executorId = '11111111-1111-4111-8111-111111111111'
const origin = 'https://api.example'
const body: T3FiniteReadBody = { environmentId: 'prostředí/原文',
  method: 'orchestration.getThreadTitles', input: { threadIds: ['mcp:český/2', 'vlákno/原文'] } }
const projected = { content: [{ type: 'text' as const, text: '{"titles":[]}' }], isError: false }
const fixture = () => {
  retireTeamContent()
  activateTeamContent({ apiOrigin: origin, userId: 'fixture', organizationId: 'org', teamId: 'team' })
  return createT3FiniteReadTransport(createApiClient({ baseUrl: origin, token: 'synthetic' }), executorId)
}

test('finite transport preserves original encoded input through the existing API envelope', async (t) => {
  const transport = fixture()
  let observed: RequestInit | undefined
  t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
    assert.equal(url, `${origin}/api/v1/executors/${executorId}/t3/finite-reads`)
    observed = init
    return Response.json({ data: projected })
  })
  assert.deepEqual(await transport.read(body, { signal: new AbortController().signal }), projected)
  assert.equal(observed?.method, 'POST')
  assert.deepEqual(JSON.parse(String(observed?.body)), body)
  assert.equal(observed?.signal?.aborted, false)
})

test('retired or cancelled callers never dispatch and injected authority is rejected', async (t) => {
  const transport = fixture()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ data: projected }) })
  const signal = new AbortController().signal
  await assert.rejects(transport.read({ ...body, token: 'never-send' } as T3FiniteReadBody, { signal }),
    { code: 'INVALID_REQUEST' })
  const cancelled = new AbortController()
  cancelled.abort()
  await assert.rejects(transport.read(body, { signal: cancelled.signal }), { name: 'AbortError' })
  retireTeamContent()
  await assert.rejects(transport.read(body, { signal }), { name: 'AbortError' })
  assert.equal(calls, 0)
})

test('account/team retirement aborts the request and suppresses late success', async (t) => {
  const transport = fixture()
  let finish!: (response: Response) => void
  let dispatched!: () => void
  const started = new Promise<void>(resolve => { dispatched = resolve })
  let requestSignal: AbortSignal | null | undefined
  t.mock.method(globalThis, 'fetch', (_url, init?: RequestInit) => {
    requestSignal = init?.signal
    dispatched()
    return new Promise<Response>(resolve => { finish = resolve })
  })
  const pending = transport.read(body, { signal: new AbortController().signal })
  await started
  activateTeamContent({ apiOrigin: origin, userId: 'other', organizationId: 'org', teamId: 'other-team' })
  assert.equal(requestSignal?.aborted, true)
  finish(Response.json({ data: projected }))
  await assert.rejects(pending, { name: 'AbortError' })
})

test('route cancellation suppresses late failures without publishing their result', async (t) => {
  const transport = fixture()
  let finish!: (response: Response) => void
  let dispatched!: () => void
  const started = new Promise<void>(resolve => { dispatched = resolve })
  let requestSignal: AbortSignal | null | undefined
  t.mock.method(globalThis, 'fetch', (_url, init?: RequestInit) => {
    requestSignal = init?.signal
    dispatched()
    return new Promise<Response>(resolve => { finish = resolve })
  })
  const route = new AbortController()
  const pending = transport.read(body, { signal: route.signal })
  await started
  route.abort()
  assert.equal(requestSignal?.aborted, true)
  finish(Response.json({ data: { untrusted: 'not-a-projected-result' } }))
  await assert.rejects(pending, { name: 'AbortError' })
})

test('shared result schema refuses oversized UTF-8 data and authority fields', async (t) => {
  const transport = fixture()
  let result: unknown = { ...projected, content: [{ type: 'text', text: '字'.repeat(50_000) }] }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: result }))
  const signal = new AbortController().signal
  await assert.rejects(transport.read(body, { signal }))
  result = { ...projected, catalogLeases: ['never-release'] }
  await assert.rejects(transport.read(body, { signal }))
})
