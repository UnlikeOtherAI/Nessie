import assert from 'node:assert/strict'
import test from 'node:test'
import { SessionMutationLoss } from '@nessie/client-core'
import { adoptSiteAgentFrameSession, refreshSiteAgentFrameSession } from '../src/lib/site-agent-frame-refresh'

test('frame handles recover lost responses, rotate, and retire without cookies', async () => {
  const beforeWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const beforeFetch = globalThis.fetch
  const events = new EventTarget()
  const calls: Array<{ path: string; input: RequestInit; handle: string }> = []
  let loseFirst = true
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    addEventListener: events.addEventListener.bind(events),
  } })
  globalThis.fetch = async (url, input) => {
    const handle = JSON.parse(input!.body as string).frameRefreshToken
    calls.push({ path: String(url), input: input!, handle })
    assert.equal(input?.credentials, 'omit')
    if (String(url).endsWith('/end')) return new Response('{}')
    if (loseFirst) { loseFirst = false; throw new TypeError('response lost after server rotation') }
    return new Response(JSON.stringify({ data: { token: 'new-access', me: {},
      frameRefreshToken: handle === 'a'.repeat(43) ? 'b'.repeat(43) : 'c'.repeat(43) } }))
  }
  try {
    adoptSiteAgentFrameSession('a'.repeat(43))
    await assert.rejects(refreshSiteAgentFrameSession(), SessionMutationLoss)
    const recovered = await refreshSiteAgentFrameSession()
    assert.ok(recovered)
    assert.equal('frameRefreshToken' in recovered, false, 'The handle stays outside ordinary session projections')
    assert.equal(calls[0]?.handle, calls[1]?.handle, 'The old handle must remain retryable after response loss')
    assert.ok(await refreshSiteAgentFrameSession())
    assert.equal(calls[2]?.handle, 'b'.repeat(43))
    adoptSiteAgentFrameSession('d'.repeat(43))
    assert.equal(calls[3]?.path.endsWith('/end'), true)
    assert.equal(calls[3]?.handle, 'c'.repeat(43))
    const event = new Event('pagehide')
    Object.assign(event, { persisted: false })
    events.dispatchEvent(event)
    assert.equal(calls[4]?.handle, 'd'.repeat(43))
    assert.equal(calls[4]?.input.keepalive, true)
    assert.equal(await refreshSiteAgentFrameSession(), null)
  } finally {
    globalThis.fetch = beforeFetch
    if (beforeWindow) Object.defineProperty(globalThis, 'window', beforeWindow)
    else delete (globalThis as Record<string, unknown>).window
  }
})
