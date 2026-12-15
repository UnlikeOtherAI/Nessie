import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient, ApiClientError } from '@nessie/client-core'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import {
  createBrowserSessionDetailProducer, connectResolvedT3Detail,
} from '../src/facades/executors/t3-session/producer'
import { detailConnectionSchema } from '../src/facades/executors/t3-session/detail-wire'
import type { ExecutorT3DetailConnectable } from '@nessie/schemas/t3-session/detail'

const route = { executorId: '7b323c69-b1c5-4afc-8d3d-8ea2d4ee0acb',
  sessionId: 'a53da143-a17d-42d1-82bc-93421dc861b4', sourceHint: 't3' as const }
const origin = 'https://api.example'
const fixture = () => {
  activateTeamContent({ apiOrigin: origin, userId: 'synthetic', organizationId: 'org', teamId: 'team' })
  const context = readTeamContentContext()
  const producer = createBrowserSessionDetailProducer(createApiClient({ baseUrl: origin, token: 'fixture' }), context)
  const resolution = {
    state: 'connectable', identity: { ...route, source: 't3',
      environmentId: 'environment:一/%2F', threadId: 'mcp:vlákno/一%2F',
      physicalRootKey: 'original-root', captureGeneration: 'original-capture' },
    routeKey: 'route/opaque', authorizationExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    credentialScope: { kind: 'thread_read', environmentId: 'environment:一/%2F', threadId: 'mcp:vlákno/一%2F' },
  }
  const mounted = `${origin}/t3/environments/route%2Fopaque/`
  const connected = { ...resolution, state: 'connected', connection: {
    environmentId: resolution.identity.environmentId, credential: 'synthetic-one-use-bootstrap',
    expiresAt: resolution.authorizationExpiresAt,
    endpoint: { providerKind: 'manual', httpBaseUrl: mounted, wsBaseUrl: mounted.replace('https:', 'wss:') + 'ws' },
  } }
  return { producer, resolution, connected }
}
const response = (data: unknown) => Response.json({ data })

test('browser producer uses canonical envelopes, exact route assertion and original connect codec', async (t) => {
  const { producer, resolution, connected } = fixture()
  const calls: { url: string; init?: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, init })
    return response(init?.method === 'POST' ? connected : resolution)
  })
  const signal = new AbortController().signal
  const resolved = await producer.resolveExecutorSessionDetail(route, signal)
  assert.equal(resolved.state, 'connectable')
  const result = await connectResolvedT3Detail(producer, route, resolved as ExecutorT3DetailConnectable, origin, signal)
  assert.equal(result.state, 'connected')
  assert.equal(calls[0]?.url,
    `${origin}/api/v1/executors/${route.executorId}/coding-sessions/${route.sessionId}/detail?sourceHint=t3`)
  assert.equal(calls[1]?.init?.body, JSON.stringify({ sourceHint: 't3' }))
  assert.equal(calls[1]?.init?.signal?.aborted, false)
})

test('source mismatch and changed capture are rejected, never native fallback', async (t) => {
  const { producer, resolution, connected } = fixture()
  let payload: unknown = { state: 'native', identity: { ...route, source: 'codex' } }
  t.mock.method(globalThis, 'fetch', async () => response(payload))
  const signal = new AbortController().signal
  await assert.rejects(producer.resolveExecutorSessionDetail(route, signal), /BINDING_REJECTED/u)
  payload = { ...connected, identity: { ...connected.identity, captureGeneration: 'replacement' } }
  await assert.rejects(connectResolvedT3Detail(producer, route,
    resolution as ExecutorT3DetailConnectable, origin, signal), /BINDING_REJECTED/u)
  payload = { state: 'unavailable', reason: 'source_unavailable',
    identity: { ...resolution.identity, threadId: 'replacement-original-thread' } }
  await assert.rejects(connectResolvedT3Detail(producer, route,
    resolution as ExecutorT3DetailConnectable, origin, signal), /BINDING_REJECTED/u)
})

test('scope retirement drops an outstanding resolution and aborts an outstanding connect', async (t) => {
  const { producer, resolution } = fixture()
  let finish: ((value: Response) => void) | undefined
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => { finish = resolve }))
  const pending = producer.resolveExecutorSessionDetail(route, new AbortController().signal)
  retireTeamContent()
  finish!(response(resolution))
  await assert.rejects(pending, { name: 'AbortError' })
  const next = fixture()
  let aborted = false
  t.mock.method(globalThis, 'fetch', (_url: Parameters<typeof fetch>[0], init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { aborted = true; reject(new DOMException('', 'AbortError')) })
    }))
  const connect = next.producer.connectExecutorT3SessionDetail(route, new AbortController().signal)
  retireTeamContent()
  await assert.rejects(connect, { name: 'AbortError' })
  assert.equal(aborted, true)
})

test('denial codes survive the shared client; rejected credential input is absent from decode errors', async (t) => {
  const { producer, connected } = fixture()
  t.mock.method(globalThis, 'fetch', async () => Response.json({ error: {
    code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED', message: 'Access changed',
  } }, { status: 403 }))
  await assert.rejects(producer.connectExecutorT3SessionDetail(route, new AbortController().signal),
    (error: unknown) => error instanceof ApiClientError && error.code === 'T3_ENVIRONMENT_AUTHORITY_CHANGED')
  const decoded = detailConnectionSchema.safeParse({ ...connected, connection: {
    ...connected.connection, environmentId: 42,
  } })
  assert.equal(decoded.success, false)
  if (!decoded.success) assert.equal(JSON.stringify(decoded.error).includes(connected.connection.credential), false)
})
