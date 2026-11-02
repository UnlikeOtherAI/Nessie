import assert from 'node:assert/strict'
import test from 'node:test'
import { readSiteAgentSessionRequest, requestSiteAgentSession } from '../src/session-handoff.js'

const installationId = '78000000-0000-4000-8000-000000000011'
test('only exact structural session requests reach the authenticated host callback', () => {
  const request = { protocol: 'nessie.embed.v1', type: 'session_request', installationId,
    attempt: '78000000-0000-4000-8000-000000000012' }
  assert.deepEqual(readSiteAgentSessionRequest(request), request)
  assert.equal(readSiteAgentSessionRequest({ ...request, teamId: 'forged' }), null)
  assert.equal(readSiteAgentSessionRequest({ ...request, attempt: 'old' }), null)
})
test('session handoff ignores foreign window, origin and attempt, and accepts no ambient bearer', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const events = new EventTarget()
  let request: Record<string, unknown> = {}
  const parent = { postMessage: (message: Record<string, unknown>) => { request = message } }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { parent,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events) } })
  try {
    const promise = requestSiteAgentSession({ installationId, hostOrigin: 'https://host.test',
      signal: new AbortController().signal })
    const send = (origin: string, source: unknown, overrides: Record<string, unknown> = {}) => {
      const event = new Event('message')
      Object.assign(event, { origin, source, data: { ...request, type: 'session_handoff',
        token: 'nessie-site-session-v1.opaque', ...overrides } })
      events.dispatchEvent(event)
    }
    send('https://foreign.test', parent)
    send('https://host.test', {})
    send('https://host.test', parent, { attempt: 'other' })
    send('https://host.test', parent, { token: 'access-token' })
    send('https://host.test', parent)
    assert.equal(await promise, 'nessie-site-session-v1.opaque')
    const host = requestSiteAgentSession({ installationId, hostOrigin: 'https://host.test',
      signal: new AbortController().signal, mode: 'host' })
    // A human login code cannot become a sponsored visitor request.
    send('https://host.test', parent)
    send('https://host.test', parent, { token: 'nessie-site-host-v1.opaque' })
    assert.equal(await host, 'nessie-site-host-v1.opaque')
    const controller = new AbortController()
    const cancelled = requestSiteAgentSession({ installationId, hostOrigin: 'https://host.test',
      signal: controller.signal })
    controller.abort()
    await assert.rejects(cancelled, { name: 'AbortError' })
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'window', descriptor)
    else delete (globalThis as Record<string, unknown>).window
  }
})
