import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient } from '@nessie/client-core'
import { registerSiteAgentCapabilities } from '@nessie/site-agent-browser'
import { T3_CATALOG_TOOL_OPERATIONS, T3_CATALOG_TOOL_MAX_BYTES } from '@nessie/schemas/t3-session/catalog'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'
import { createT3CatalogTransport } from '../src/facades/executors/t3-session/catalog'
import { createT3CatalogSiteAgentCapabilities } from '../src/facades/executors/t3-session/catalog-site-agent'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { catalogTarget, catalogToolInput, catalogToolPage } from './support/t3-catalog-tool-fixture'

const fixture = () => {
  activateTeamContent({ apiOrigin: 'https://api.example', userId: 'synthetic', organizationId: 'org', teamId: 'team' })
  let mounted = true
  const transport = createT3CatalogTransport(createApiClient({ baseUrl: 'https://api.example', token: 'fixture' }))
  const definitions = createT3CatalogSiteAgentCapabilities(transport,
    { targets: [catalogTarget], current: () => mounted })
  const document = new EventTarget() as Document
  const dispose = registerSiteAgentCapabilities({ ownerDocument: document } as HTMLElement, definitions)
  const invoke = async (operation = T3_CATALOG_TOOL_OPERATIONS[0]!,
    raw: Record<string, unknown> = catalogToolInput(operation),
    caller = new AbortController().signal) => {
    const registration = siteAgentCapabilities(document)[0]!
    const registered = registration.definitions.find(item => item.name === operation.name)!
    return await registered.execute(raw, {
      signal: AbortSignal.any([caller, registration.signal]),
    }) as Record<string, unknown>
  }
  return { transport, definitions, document, dispose, invoke, retirePage: () => { mounted = false } }
}

test('registered inventory is the shared finite read table, without execution or human approval', () => {
  const f = fixture()
  try {
    assert.deepEqual(f.definitions.map(item => item.name), T3_CATALOG_TOOL_OPERATIONS.map(item => item.name))
    for (const definition of f.definitions) {
      assert.deepEqual(definition.annotations, {
        readOnlyHint: true, consequentialHint: false, untrustedContentHint: true,
      })
      assert.ok(definition.description.length <= 500)
      assert.ok(new TextEncoder().encode(JSON.stringify(definition.inputSchema)).length <= 8_000)
    }
    assert.deepEqual(createT3CatalogSiteAgentCapabilities(f.transport, { targets: [], current: () => true }), [])
  } finally { f.dispose() }
})

test('each registered method dispatches canonical GET, preserving original reply, IDs, order and all fences', async t => {
  const f = fixture()
  try {
    for (const operation of T3_CATALOG_TOOL_OPERATIONS) {
      const input = catalogToolInput(operation)
      const expected = catalogToolPage(input)
      const calls: { path: string; init?: RequestInit }[] = []
      t.mock.method(globalThis, 'fetch', async (url, init?: RequestInit) => {
        calls.push({ path: String(url), init }); return Response.json({ data: expected })
      })
      assert.deepEqual(await f.invoke(operation, input), expected)
      assert.equal(calls.length, 1)
      const url = new URL(calls[0]!.path)
      assert.equal(url.pathname, '/api/v1/executors/executor-sessions/catalog/t3')
      assert.deepEqual(Object.fromEntries(url.searchParams), input)
      assert.equal(calls[0]!.init?.method, 'GET')
      assert.equal(calls[0]!.init?.body, undefined)
    }
  } finally { f.dispose() }
})

test('wrong target, strict method inputs and injected authority never reach HTTP', async t => {
  const f = fixture()
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('must not dispatch') })
  try {
    for (const operation of T3_CATALOG_TOOL_OPERATIONS) {
      const input = catalogToolInput(operation)
      for (const raw of [{ ...input, environmentId: 'another' }, { ...input, executorId: '22222222-0000-4000-8000-000000000001' },
        ...['actor', 'grant', 'token', 'approval', 'connectionEpoch', 'commandId'].map(key => ({ ...input, [key]: 'private-input' }))]) {
        const result = await f.invoke(operation, raw)
        assert.equal(result.state, 'unavailable')
        assert.equal(JSON.stringify(result).includes('private-input'), false)
      }
    }
    assert.equal(calls, 0)
  } finally { f.dispose() }
})

test('canonical failure states and HTTP revocation stay explicit; retry re-admits the exact same cursor', async t => {
  const f = fixture()
  const operation = T3_CATALOG_TOOL_OPERATIONS.find(item => 'cursor' in item.inputSchema.shape)!
  const input = catalogToolInput(operation)
  const paths: string[] = []
  let status = 'denied'
  t.mock.method(globalThis, 'fetch', async url => {
    paths.push(String(url))
    if (status === 'http-denied') return Response.json({ error: { code: 'DENIED', message: 'private-server-error' } }, { status: 403 })
    if (status === 'network') throw new Error('private-server-error')
    return Response.json({ data: status === 'available' ? catalogToolPage(input) : { state: status } })
  })
  try {
    for (status of ['denied', 'offline', 'stale', 'unavailable']) assert.deepEqual(await f.invoke(operation), { state: status })
    status = 'http-denied'; assert.deepEqual(await f.invoke(operation), { state: 'denied' })
    status = 'network'; assert.equal((await f.invoke(operation)).reason, 'catalog_read_failed')
    status = 'available'; assert.equal((await f.invoke(operation)).state, 'available')
    assert.equal(new Set(paths).size, 1)
    assert.equal(paths.length, 7)
  } finally { f.dispose() }
})

test('caller, registry, page and team retirement suppress late successes and failures', async t => {
  for (const boundary of ['caller', 'registry', 'page', 'team'] as const) for (const fail of [false, true]) {
    const f = fixture()
    const caller = new AbortController()
    let finish!: () => void
    let started!: () => void
    const dispatched = new Promise<void>(resolve => { started = resolve })
    t.mock.method(globalThis, 'fetch', async () => {
      started(); await new Promise<void>(resolve => { finish = resolve })
      if (fail) throw new Error('late-private-error')
      return Response.json({ data: catalogToolPage(catalogToolInput(T3_CATALOG_TOOL_OPERATIONS[0]!)) })
    })
    try {
      const pending = f.invoke(undefined, undefined, caller.signal)
      await dispatched
      if (boundary === 'caller') caller.abort()
      else if (boundary === 'registry') f.dispose()
      else if (boundary === 'page') f.retirePage()
      else retireTeamContent()
      finish()
      const result = await pending
      assert.equal(result.state, 'unavailable')
      assert.equal(JSON.stringify(result).includes('late-private-error'), false)
      assert.equal(result.reply, undefined)
    } finally { f.dispose() }
  }
})

test('shared projector rejects corrupt mappings and wrong original methods without browser-side schema copies', async t => {
  const f = fixture()
  const operation = T3_CATALOG_TOOL_OPERATIONS[0]!
  let value: unknown = { ...catalogToolPage(catalogToolInput(operation)), identities: [] }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: value }))
  try {
    assert.equal((await f.invoke()).reason, 'invalid_result')
    value = catalogToolPage(catalogToolInput(T3_CATALOG_TOOL_OPERATIONS.find(item => 'cursor' in item.inputSchema.shape)!))
    assert.equal((await f.invoke()).reason, 'invalid_result')
  } finally { f.dispose() }
})

test('canonical and smaller page budgets refuse entire results without inventing rows or cursors', async t => {
  const f = fixture()
  const input = catalogToolInput(T3_CATALOG_TOOL_OPERATIONS[0]!)
  let value = catalogToolPage(input, '原'.repeat(10_000))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: value }))
  try {
    assert.deepEqual(await f.invoke(), { state: 'unavailable', reason: 'page_result_too_large', limitBytes: 24_000 })
    value = catalogToolPage(input, '原'.repeat(60_000))
    assert.deepEqual(await f.invoke(), { state: 'unavailable', reason: 'tool_result_too_large', limitBytes: T3_CATALOG_TOOL_MAX_BYTES })
    assert.equal(value.nextCursor, 'exact/cursor+原文')
  } finally { f.dispose() }
})
