import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createNativeExternalAuthDeliveryQueue,
  externalAuthErrorResult,
  externalAuthSessionCallbackUrl,
  flushNativeExternalAuthDelivery,
  isNativeAuthCallbackUrl,
  mapExternalAuthSessionResult,
  nativeExternalAuthDeliveryScript,
} from './external-auth-delivery'

const CALLBACK = 'nessie://auth/callback'
const FAMILY_CALLBACK = 'nessie-family://auth/callback'

test('maps every Expo auth-session terminal result to an exact-state callback delivery', () => {
  assert.deepEqual(mapExternalAuthSessionResult(
    { type: 'success', url: 'nessie://auth/callback?code=x' },
    CALLBACK,
    'pkce-state',
  ), {
    callbackUrl: 'nessie://auth/callback?code=x&state=pkce-state',
    kind: 'callback',
  })
  assert.equal(
    mapExternalAuthSessionResult(
      { type: 'success', url: 'nessie://auth/callback?code=x&state=provider-state' },
      CALLBACK,
      'launch-state',
    ).callbackUrl,
    'nessie://auth/callback?code=x&state=provider-state',
  )
  for (const type of ['cancel', 'dismiss']) {
    assert.deepEqual(mapExternalAuthSessionResult({ type }, CALLBACK, 'pkce-state'), {
      callbackUrl: 'nessie://auth/callback?error=access_denied&state=pkce-state',
      kind: 'cancelled',
    })
  }
  assert.equal(mapExternalAuthSessionResult({ type: 'success', url: 'https://example.test/?code=x' }, CALLBACK).kind, 'error')
  assert.deepEqual(mapExternalAuthSessionResult({ type: 'locked' }, CALLBACK, 'pkce-state'), {
    callbackUrl: 'nessie://auth/callback?error=native_auth_error&state=pkce-state',
    kind: 'error',
  })
})

test('the family app addresses every terminal result to its own scheme', () => {
  assert.deepEqual(mapExternalAuthSessionResult({ type: 'cancel' }, FAMILY_CALLBACK, 's1'), {
    callbackUrl: 'nessie-family://auth/callback?error=access_denied&state=s1',
    kind: 'cancelled',
  })
  assert.deepEqual(externalAuthErrorResult(FAMILY_CALLBACK, 's1'), {
    callbackUrl: 'nessie-family://auth/callback?error=native_auth_error&state=s1',
    kind: 'error',
  })
  assert.equal(
    mapExternalAuthSessionResult({ type: 'success', url: `${FAMILY_CALLBACK}?code=c` }, FAMILY_CALLBACK, 's1').callbackUrl,
    'nessie-family://auth/callback?code=c&state=s1',
  )
})

test('connector consent needs its own callback and the state actually returned by Nessie', () => {
  const callback = 'nessie://consent/callback'
  const complete = (url: string) => mapExternalAuthSessionResult({ type: 'success', url }, callback, 'expected', true)
  const success = `${callback}?state=expected&connected=google`
  assert.deepEqual(complete(success), { kind: 'callback', callbackUrl: success })
  for (const url of [
    `${callback}?connected=google`,
    `${callback}?state=other&connected=google`,
    `${CALLBACK}?state=expected&code=secret`,
  ]) assert.equal(complete(url).kind, 'error')
})

test('the auth session waits for the return the page asked for, and only this app\'s own', () => {
  // A page older than per-app sign-in names none and asked the provider for Nessie's.
  assert.equal(externalAuthSessionCallbackUrl(undefined, FAMILY_CALLBACK), CALLBACK)
  assert.equal(externalAuthSessionCallbackUrl(FAMILY_CALLBACK, FAMILY_CALLBACK), FAMILY_CALLBACK)
  assert.equal(externalAuthSessionCallbackUrl(CALLBACK, CALLBACK), CALLBACK)
  for (const other of [CALLBACK, 'https://family.nessie.works/app/login', 42, null, '']) {
    assert.equal(externalAuthSessionCallbackUrl(other, FAMILY_CALLBACK), null, String(other))
  }
})

test('only the running app\'s own sign-in return is taken from an opened address', () => {
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?code=c&state=s`, FAMILY_CALLBACK), true)
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?error=access_denied`, FAMILY_CALLBACK), true)
  assert.equal(isNativeAuthCallbackUrl(FAMILY_CALLBACK, FAMILY_CALLBACK), true)
  for (const other of [
    `${CALLBACK}?code=c`,
    'nessie-family://auth/callbackx?code=c',
    'nessie-family://auth/callback/more?code=c',
    'nessie-family://auth/callback#code=c',
    'nessie-family://dictation?keyboard=1',
    'nessie-family://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8083',
    'https://family.nessie.works/app/login?code=c',
  ]) assert.equal(isNativeAuthCallbackUrl(other, FAMILY_CALLBACK), false, other)
  assert.equal(isNativeAuthCallbackUrl(`${FAMILY_CALLBACK}?code=c`, CALLBACK), false)
})

test('native delivery queue advances only after async SPA completion acknowledges it', async () => {
  const queue = createNativeExternalAuthDeliveryQueue(2)
  const first = queue.enqueue('nessie://auth/callback?code=one')
  const second = queue.enqueue('nessie://auth/callback?code=two')
  assert.deepEqual(queue.head(), first)

  const script = nativeExternalAuthDeliveryScript(first)
  assert.match(script, /typeof w\.__nessieExternalAuthCallback!=='function'/)
  assert.match(script, /nessie:external-auth-delivered/)
  assert.doesNotMatch(script, /__nessiePendingExternalAuthCallbacks/)

  const posted: string[] = []
  let finish: (() => void) | undefined
  const completion = new Promise<void>((resolve) => { finish = resolve })
  const nativeWindow = {
    ReactNativeWebView: { postMessage: (message: string) => posted.push(message) },
    __nessieExternalAuthCallback: () => completion,
  }
  Function('window', script)(nativeWindow)
  await Promise.resolve()
  assert.equal(posted.length, 0)
  assert.deepEqual(queue.head(), first)
  finish?.()
  await completion
  await Promise.resolve()
  assert.equal(posted.length, 1)

  queue.acknowledge(first.id)
  assert.deepEqual(queue.head(), second)
  queue.acknowledge(second.id)
  assert.equal(queue.head(), null)
})

test('native delivery remains queued when a WebView reload interrupts completion', async () => {
  const queue = createNativeExternalAuthDeliveryQueue()
  const delivery = queue.enqueue('nessie://auth/callback?code=one&state=s1')
  const script = nativeExternalAuthDeliveryScript(delivery)
  const posted: string[] = []
  Function('window', script)({
    ReactNativeWebView: { postMessage: (message: string) => posted.push(message) },
    __nessieExternalAuthCallback: () => Promise.reject(new Error('reload')),
  })
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(posted.map((message) => JSON.parse(message)), [
    { type: 'nessie:external-auth-callback-failed', id: delivery.id },
  ])
  assert.deepEqual(queue.head(), delivery)

  Function('window', script)({
    ReactNativeWebView: { postMessage: (message: string) => posted.push(message) },
    __nessieExternalAuthCallback: async () => undefined,
  })
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(JSON.parse(posted[1]), { type: 'nessie:external-auth-delivered', id: delivery.id })
})

test('app resume replays the unacknowledged native callback and stops after acknowledgement', () => {
  const queue = createNativeExternalAuthDeliveryQueue()
  const delivery = queue.enqueue('nessie://auth/callback?code=one&state=s1')
  const injected: string[] = []

  assert.equal(flushNativeExternalAuthDelivery(queue, (script) => injected.push(script)), true)
  assert.equal(flushNativeExternalAuthDelivery(queue, (script) => injected.push(script)), true)
  assert.equal(injected.length, 2)
  assert.equal(injected[0], injected[1])

  queue.acknowledge(delivery.id)
  assert.equal(flushNativeExternalAuthDelivery(queue, (script) => injected.push(script)), false)
  assert.equal(injected.length, 2)
})

test('native delivery queue stays bounded across WebView reloads', () => {
  const queue = createNativeExternalAuthDeliveryQueue(2)
  queue.enqueue('one')
  const second = queue.enqueue('two')
  queue.enqueue('three')
  assert.deepEqual(queue.head(), second)
})

test('a lost acknowledgement expires after delivery and the next result is injected', (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const queue = createNativeExternalAuthDeliveryQueue(4, 100)
  const first = queue.enqueue('first')
  const second = queue.enqueue('second')
  const injected: string[] = []
  const flush = () => flushNativeExternalAuthDelivery(queue, (script) => injected.push(script))
  queue.subscribe(flush)

  context.mock.timers.tick(100)
  assert.equal(queue.head(), first)
  flush()
  context.mock.timers.tick(60)
  flush()
  context.mock.timers.tick(40)
  assert.equal(queue.head(), second)
  assert.equal(injected.at(-1), nativeExternalAuthDeliveryScript(second))

  queue.acknowledge(first.id)
  assert.equal(queue.head(), second)
  queue.acknowledge(second.id)
  context.mock.timers.tick(100)
  assert.equal(queue.head(), null)
})
