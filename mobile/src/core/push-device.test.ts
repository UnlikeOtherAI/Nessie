import assert from 'node:assert/strict'
import test from 'node:test'
import { answer, faults, FakeSessionModule, settled, signedIn } from './core-fixtures'
import type { CoreServiceContext } from './contract'
import { PushDevice, type PushRegistration, type PushSource } from './services/push'
import { createSessionRequest } from './session/request'
import { SessionStore } from './session/store'
import type { PushKeyName } from './sign-in/secrets'

type Sent = { method: string; path: string; body: Record<string, unknown>; bearer: string; kept: string | undefined }
type Answer = Response | Error | Promise<Response>

const PROOF = 'p'.repeat(43)
const phone = (token: string): PushRegistration => ({ platform: 'ios', token, apnsEnvironment: 'production' })

class FakeSource implements PushSource {
  now: PushRegistration | null = phone('token-1')
  /** What the system hands out once the token was given up. */
  next: PushRegistration | null = null
  gaveUp = 0
  private listener: ((registration: PushRegistration) => void) | null = null

  read(): Promise<PushRegistration | null> { return Promise.resolve(this.now) }
  onChange(listener: (registration: PushRegistration) => void): () => void {
    this.listener = listener
    return () => { this.listener = null }
  }
  changed(registration: PushRegistration): void { this.listener?.(registration) }
  giveUp(): Promise<void> {
    this.gaveUp += 1
    this.now = this.next ?? this.now
    return Promise.resolve()
  }
}

const forever = (): Promise<void> => new Promise(() => {})
const accepted = (): Answer => answer({ ownershipProof: PROOF }, 201)

const setUp = async (reply: (sent: Sent) => Answer = accepted, wait = forever) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report)
  module.prepare('restore', signedIn())
  await store.restore()
  const sent: Sent[] = []
  const keys = new Map<PushKeyName, string>()
  const request = createSessionRequest(store, 'https://api.test', async (url, { method, headers, body }) => {
    const call = {
      method, path: url.slice('https://api.test'.length), bearer: headers.authorization ?? '',
      body: JSON.parse(body ?? '{}') as Record<string, unknown>, kept: keys.get('push-recovery-key'),
    }
    sent.push(call)
    const outcome = await reply(call)
    if (outcome instanceof Error) throw outcome
    return outcome
  })
  const source = new FakeSource()
  let front: (foreground: boolean) => void = () => {}
  const context: CoreServiceContext = {
    request,
    session: () => { throw new Error('Not asked for.') },
    navigation: { open: () => {}, back: () => {}, select: () => {} },
    onForeground: listener => {
      front = listener
      return () => { front = () => {} }
    },
  }
  const device = new PushDevice({
    source, report, random: count => new Uint8Array(count).fill(7), wait,
    secrets: {
      pushKey: name => Promise.resolve(keys.get(name) ?? null),
      keepPushKey: (name, value) => {
        keys.set(name, value)
        return Promise.resolve()
      },
    },
  })
  return { context, device, keys, messages, request, sent, source, foreground: () => front(true) }
}

test('a phone registers with a key it kept first, and keeps the proof the server hands out', async () => {
  const { context, device, keys, sent } = await setUp()
  device.service.start(context)
  await settled()
  const key = '07'.repeat(32)
  assert.deepEqual(sent, [{
    method: 'POST', path: '/api/v1/messaging/devices', bearer: 'Bearer bearer-1', kept: key,
    body: { platform: 'ios', token: 'token-1', apnsEnvironment: 'production', deviceRecoveryKey: key },
  }])
  assert.equal(keys.get('push-ownership-proof'), PROOF)
})

test('one token is registered once for a session, and a new one follows it with the proof', async () => {
  const { context, device, foreground, sent, source } = await setUp()
  device.service.start(context)
  source.changed(phone('token-1'))
  await settled()
  foreground()
  await settled()
  assert.equal(sent.length, 1)
  source.changed(phone('token-2'))
  await settled()
  assert.deepEqual([sent[1]?.body.token, sent[1]?.body.ownershipProof], ['token-2', PROOF])
})

test('live progress reaches this phone through what the system hands out later', async () => {
  const { context, device, sent, source } = await setUp()
  device.service.start(context)
  await settled()
  const known = { ...phone('token-1'), liveProgress: { startToken: 'ab'.repeat(32) } }
  source.changed(known)
  source.changed(known)
  await settled()
  source.changed(phone('token-1'))
  await settled()
  assert.deepEqual(sent.map(({ body }) => [body.token, body.liveProgress]),
    [['token-1', undefined], ['token-1', known.liveProgress], ['token-1', undefined]])
})

test('a phone without permission, or without the server, is registered when the app comes to the front', async () => {
  let works = false
  const { context, device, foreground, messages, sent, source } = await setUp(() =>
    works ? answer({}, 201) : new TypeError('Network request failed'))
  source.now = null
  device.service.start(context)
  await settled()
  assert.equal(sent.length, 0)
  source.now = phone('token-1')
  foreground()
  await settled()
  works = true
  foreground()
  await settled()
  foreground()
  await settled()
  assert.equal(sent.length, 2)
  assert.deepEqual(messages(), ['Network request failed'])
})

test('a sign-out waits for a registration on its way, then removes it with its own bearer', async () => {
  let land: (response: Response) => void = () => {}
  const { context, device, request, sent, source } = await setUp(({ method }) =>
    method === 'POST' ? new Promise(resolve => { land = resolve }) : new Response(null, { status: 204 }))
  const stop = device.service.start(context)
  await settled()
  const removed = device.remove(request)
  land(answer({ ownershipProof: PROOF }, 201))
  await removed
  stop()
  assert.deepEqual(sent.map(({ method, path, bearer }) => [method, path, bearer]), [
    ['POST', '/api/v1/messaging/devices', 'Bearer bearer-1'],
    ['DELETE', '/api/v1/messaging/devices/token-1', 'Bearer bearer-1'],
  ])
  assert.equal(source.gaveUp, 0)
})

test('without the server the phone gives its token up, and the sign-out goes on', async () => {
  const { context, device, messages, request, source } = await setUp(({ method }) =>
    method === 'POST' ? answer({}, 201) : new TypeError('Network request failed'))
  device.service.start(context)
  await settled()
  await device.remove(request)
  assert.equal(source.gaveUp, 1)
  assert.deepEqual(messages(), ['Network request failed'])
})

test('a server that never answers does not hold a sign-out', async () => {
  const { context, device, request, source } = await setUp(({ method }) =>
    method === 'POST' ? answer({}, 201) : new Promise(() => {}), settled)
  device.service.start(context)
  await settled()
  await device.remove(request)
  assert.equal(source.gaveUp, 1)
})

test('a phone that belongs to somebody else gives a token it cannot replace up, and asks once an account', async () => {
  let owner = false
  const { context, device, foreground, keys, messages, sent, source } = await setUp(() => owner
    ? answer({ ownershipProof: PROOF }, 201) : answer({ code: 'DEVICE_OWNERSHIP_PROOF_REQUIRED' }, 403))
  const stop = device.service.start(context)
  await settled()
  foreground()
  source.changed(phone('token-1'))
  await settled()
  assert.equal(sent.length, 1)
  assert.equal(source.gaveUp, 2)
  assert.equal(messages().length, 1)
  // The person it belongs to signs in, and the server takes the new key from them.
  stop()
  owner = true
  device.service.start(context)
  await settled()
  assert.equal(sent.length, 2)
  assert.equal(keys.get('push-ownership-proof'), PROOF)
})

test('a token whose keys an earlier installation took along is replaced once', async () => {
  const { context, device, messages, sent, source } = await setUp(({ body }) => body.token === 'token-1'
    ? answer({ code: 'DEVICE_OWNERSHIP_PROOF_REQUIRED' }, 403) : answer({}, 201))
  source.next = phone('token-2')
  device.service.start(context)
  await settled()
  assert.deepEqual(sent.map(({ body }) => body.token), ['token-1', 'token-2'])
  assert.deepEqual(messages(), [])
})
