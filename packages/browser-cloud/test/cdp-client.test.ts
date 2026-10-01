import assert from 'node:assert/strict'
import test from 'node:test'

import { connectCdp, type CdpTargetEvent } from '../src/cdp-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from '../src/errors.js'
import type { PinnedWebSocket, PinnedWebSocketOptions } from '../src/pinned-websocket.js'

const targetRows = [
  { targetId: 'target-a', type: 'page', title: 'A', url: 'https://example.test/a' },
  {
    targetId: 'target-popup', type: 'page', title: 'Popup', url: 'about:blank', openerId: 'target-a',
  },
]

const fakeCdpSocket = (capture: (
  method: string,
  params: Record<string, unknown>,
  sessionId: string | null,
) => void) => {
  let onMessage: ((payload: string) => void) | null = null
  const socket: PinnedWebSocket = {
    send: (payload) => {
      const request = JSON.parse(payload) as {
        id: number
        method: string
        params: Record<string, unknown>
        sessionId?: string
      }
      capture(request.method, request.params, request.sessionId ?? null)
      const result = request.method === 'Target.getTargets'
        ? { targetInfos: targetRows }
        : request.method === 'Target.attachToTarget'
          ? { sessionId: `session-${String(request.params.targetId)}` }
          : {}
      queueMicrotask(() => onMessage?.(JSON.stringify({ id: request.id, result })))
    },
    close: () => undefined,
    closed: new Promise(() => undefined),
  }
  const openImpl = async (_url: string, handlers: PinnedWebSocketOptions): Promise<PinnedWebSocket> => {
    onMessage = handlers.onMessage
    return socket
  }
  const emit = (message: Record<string, unknown>): void => onMessage?.(JSON.stringify(message))
  return { openImpl, emit }
}

test('target-aware attach pins commands to its target without changing the legacy selected page', async () => {
  const calls: Array<{ method: string; sessionId: string | null }> = []
  const fake = fakeCdpSocket((method, _params, sessionId) => calls.push({ method, sessionId }))
  const client = await connectCdp('wss://connect.browserbase.com/session', { openImpl: fake.openImpl })

  const targetSession = await client.attachToTarget('target-a')
  await client.call('Page.navigate', { url: 'https://example.test/target-a' }, { sessionId: targetSession })

  assert.equal(targetSession, 'session-target-a')
  assert.equal(client.pageSessionId(), null)
  assert.deepEqual(calls.slice(-4), [
    { method: 'Page.enable', sessionId: targetSession },
    { method: 'DOM.enable', sessionId: targetSession },
    { method: 'Accessibility.enable', sessionId: targetSession },
    { method: 'Page.navigate', sessionId: targetSession },
  ])
  client.close()
})

test('target discovery retains popup opener lineage and forwards unsolicited target events', async () => {
  const fake = fakeCdpSocket(() => {})
  const client = await connectCdp('wss://connect.browserbase.com/session', { openImpl: fake.openImpl })
  const events: CdpTargetEvent[] = []
  const unsubscribe = client.onTargetEvent((event) => events.push(event))

  assert.equal((await client.targets()).find((target) => target.targetId === 'target-popup')?.openerId, 'target-a')
  fake.emit({
    method: 'Target.targetCreated',
    params: { targetInfo: targetRows[1] },
  })
  fake.emit({
    method: 'Target.targetInfoChanged',
    params: { targetInfo: targetRows[1] },
  })
  fake.emit({ method: 'Target.targetDestroyed', params: { targetId: 'target-popup' } })
  fake.emit({
    method: 'Target.detachedFromTarget',
    params: { sessionId: 'session-target-popup', targetId: 'target-popup' },
  })

  assert.deepEqual(events, [
    { type: 'created', target: { ...targetRows[1] } },
    { type: 'changed', target: { ...targetRows[1] } },
    { type: 'destroyed', targetId: 'target-popup' },
    { type: 'detached', sessionId: 'session-target-popup', targetId: 'target-popup' },
  ])
  unsubscribe()
  client.close()
})

test('a target event listener failure closes the CDP channel', async () => {
  const fake = fakeCdpSocket(() => {})
  const client = await connectCdp('wss://connect.browserbase.com/session', { openImpl: fake.openImpl })
  client.onTargetEvent(() => { throw new Error('private listener detail') })
  fake.emit({ method: 'Target.targetDestroyed', params: { targetId: 'target-a' } })

  await assert.rejects(client.call('Target.getTargets', {}, { sessionId: null }), /event handler failed/)
  client.close()
})

test('target listeners are removed when unsubscribed', async () => {
  const fake = fakeCdpSocket(() => {})
  const client = await connectCdp('wss://connect.browserbase.com/session', { openImpl: fake.openImpl })
  let received = 0
  const unsubscribe = client.onTargetEvent(() => { received += 1 })
  unsubscribe()
  fake.emit({ method: 'Target.targetDestroyed', params: { targetId: 'target-a' } })
  assert.equal(received, 0)
  client.close()
})

test('closing fences new commands immediately while a dispatched command keeps its unknown outcome', async () => {
  let sent = 0
  const fake = fakeCdpSocket(() => { sent += 1 })
  const client = await connectCdp('wss://connect.browserbase.com/session', { openImpl: fake.openImpl })
  const inFlight = client.call('Input.insertText', { text: 'synthetic' }, { sessionId: 'page' })
  client.close()
  await assert.rejects(inFlight, (error: unknown) =>
    error instanceof CloudBrowserError && error.code === CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED)
  await assert.rejects(client.call('Input.insertText', { text: 'retry' }, { sessionId: 'page' }),
    (error: unknown) => error instanceof CloudBrowserError && error.code === CLOUD_BROWSER_ERROR_CODES.NO_SESSION)
  assert.equal(sent, 1)
})
