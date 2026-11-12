import assert from 'node:assert/strict'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { createNativeDocumentBridge, nativeDocumentBootstrap } from './native-document-bridge'
import { createNativeExternalAuthDeliveryQueue, flushNativeExternalAuthDelivery } from './external-auth-delivery'

const admin = 'https://app.nessie.example'
const page = (origin = admin, top = true) => {
  const messages: string[] = []
  const context = createContext({
    location: { origin },
    ReactNativeWebView: { postMessage: (text: string) => messages.push(text) },
    addEventListener: () => undefined,
  })
  runInContext(`window = globalThis; window.top = ${top ? 'window' : '{}'};`, context)
  return {
    context, messages,
    run: (script: string): unknown => runInContext(script, context),
    post: (payload: unknown): void => { runInContext(`ReactNativeWebView.postMessage(${JSON.stringify(JSON.stringify(payload))})`, context) },
  }
}

const harness = () => {
  let nextNonce = 0
  const injected: string[] = []
  const bridge = createNativeDocumentBridge(admin, () => `native-nonce-${++nextNonce}`, (script) => injected.push(script))
  const document = page()
  const received: unknown[] = []
  const drain = (): void => {
    while (document.messages.length || injected.length) {
      while (document.messages.length) {
        const message = bridge.receive({ url: admin, data: document.messages.shift()! })
        if (message && !(typeof message === 'object' && 'type' in message
          && message.type === 'nessie:document-bound')) received.push(message)
      }
      while (injected.length) document.run(injected.shift()!)
    }
  }
  return { bridge, document, received, injected, drain }
}

test('bootstrap queues early messages and every privileged action crosses the same envelope gate', () => {
  const fixture = harness()
  fixture.document.run(nativeDocumentBootstrap(admin, ''))
  const types = [
    'nessie:route', 'nessie:external-auth', 'nessie:external-auth-ready', 'nessie:external-auth-delivered',
    'nessie:voice-call-start', 'nessie:voice-call-mute', 'nessie:voice-call-end', 'nessie:open-external',
    'nessie:connector-authorization', 'nessie:haptic', 'nessie:app-icon', 'nessie:full-refresh',
    'nessie:kelpie', 'nessie:file-export', 'nessie:link-share', 'nessie:admin-cache',
    'nessie:screen', 'nessie:attention', 'nessie:screen-bar', 'nessie:locale',
  ]
  for (const type of types) fixture.document.post({ type })
  assert.equal(fixture.document.messages.length, 1, 'only the readiness request precedes the nonce')
  fixture.drain()
  assert.deepEqual(fixture.received, types.map(type => ({ type })))
  for (const type of types) {
    // Legacy Android reports the top URL even when an embedded frame calls the raw native interface.
    assert.equal(fixture.bridge.receive({ url: admin, data: JSON.stringify({ type }) }), null)
    assert.equal(fixture.bridge.receive({ url: admin, data: JSON.stringify({
      type: 'nessie:document-message', documentId: 'forged-frame', nonce: 'guessed', payload: { type },
    }) }), null)
  }
})

test('foreign and opaque documents and subframes cannot bootstrap native capabilities', () => {
  for (const [origin, top] of [[admin, false], ['https://foreign.test', true], ['null', true]] as const) {
    const document = page(origin, top)
    document.run(nativeDocumentBootstrap(admin, 'window.bootstrapped = true;'))
    assert.equal(document.run('window.bootstrapped'), undefined)
    assert.deepEqual(document.messages, [])
  }
})

test('forged readiness cannot install or replace a document binding', () => {
  const fixture = harness()
  fixture.document.run(nativeDocumentBootstrap(admin, ''))
  fixture.bridge.receive({ url: admin, data: JSON.stringify({
    type: 'nessie:document-ready', documentId: 'legacy-frame',
  }) })
  fixture.bridge.send('window.leaked = true;')
  assert.equal(fixture.injected.length, 1, 'only the guarded challenge may be sent before acknowledgement')
  fixture.drain()
  assert.equal(fixture.document.run('window.leaked'), undefined)
  fixture.bridge.receive({ url: admin, data: JSON.stringify({
    type: 'nessie:document-ready', documentId: 'another-frame',
  }) })
  assert.deepEqual(fixture.injected, [])
  fixture.document.post({ type: 'nessie:route', path: '/channels' })
  fixture.drain()
  assert.deepEqual(fixture.received, [{ type: 'nessie:route', path: '/channels' }])
})

test('navigation rejects old nonces and pending replies even at the same origin', () => {
  const fixture = harness()
  fixture.document.run(nativeDocumentBootstrap(admin, ''))
  fixture.drain()
  fixture.document.post({ type: 'nessie:external-auth', url: 'synthetic' })
  const old = fixture.document.messages.shift()!
  const reply = fixture.bridge.sender()
  assert.equal(fixture.bridge.receive({ url: 'https://foreign.test', data: old }), null)
  assert.equal(fixture.bridge.receive({ url: `blob:${admin}/opaque`, data: old }), null)
  fixture.bridge.retire()
  assert.equal(fixture.bridge.receive({ url: admin, data: old }), null)
  reply('window.leaked = true;')
  assert.deepEqual(fixture.injected, [])
  // The same document can recover a delayed load-start signal without losing its wrapper.
  fixture.document.run(nativeDocumentBootstrap(admin, ''))
  fixture.drain()
  assert.equal(fixture.bridge.receive({ url: admin, data: old }), null)
  fixture.document.post({ type: 'nessie:route', path: '/channels' })
  fixture.drain()
  assert.deepEqual(fixture.received, [{ type: 'nessie:route', path: '/channels' }])
})

test('outbound scripts check origin, top frame and document nonce at execution time', () => {
  const fixture = harness()
  fixture.document.run(nativeDocumentBootstrap(admin, ''))
  fixture.drain()
  fixture.bridge.send('window.sensitive = "push-registration";')
  const script = fixture.injected.shift()!
  for (const change of [
    'location.origin = "https://foreign.test";', 'location.origin = "null";',
    'window.top = {};', 'window.__nessieDocumentBridge.nonce = "stale";',
  ]) {
    const target = page()
    target.run(nativeDocumentBootstrap(admin, ''))
    target.run(`window.__nessieDocumentBridge = ${fixture.document.run('JSON.stringify(window.__nessieDocumentBridge)')};`)
    target.run(change)
    target.run(script)
    assert.equal(target.run('window.sensitive'), undefined)
  }
  const replacement = page()
  replacement.run(script)
  assert.equal(replacement.run('window.sensitive'), undefined)
  fixture.document.run(script)
  assert.equal(fixture.document.run('window.sensitive'), 'push-registration')
})

test('OAuth callback delivery preserves connection proof queries and survives document reload', async () => {
  const fixture = harness()
  const queue = createNativeExternalAuthDeliveryQueue()
  const callback = 'nessie://auth/callback?kind=connection&state=provider%2Bstate&proof=callback%2Fonly%3D'
  queue.enqueue(callback)
  flushNativeExternalAuthDelivery(queue, fixture.bridge.send)
  assert.deepEqual(fixture.injected, [])
  fixture.document.run(nativeDocumentBootstrap(admin, 'window.__nessieExternalAuthCallback = url => { window.callback = url; };'))
  fixture.drain()
  flushNativeExternalAuthDelivery(queue, fixture.bridge.send)
  fixture.drain()
  await new Promise<void>(resolve => setImmediate(resolve))
  fixture.drain()
  assert.equal(fixture.document.run('window.callback'), callback)
  assert.deepEqual(fixture.received, [{ type: 'nessie:external-auth-delivered', id: 1 }])
  assert.equal(queue.head()?.url, callback, 'only an admitted acknowledgement consumes the queue')
  queue.acknowledge(1)
  assert.equal(queue.head(), null)
})
