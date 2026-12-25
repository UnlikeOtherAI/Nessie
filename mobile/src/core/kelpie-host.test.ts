import assert from 'node:assert/strict'
import test from 'node:test'
import type { CoreServiceContext, SignedInSession } from './contract'
import { answer, faults, id, sessionOf, settled } from './core-fixtures'
import { KelpieHost, type KelpieNative } from './services/kelpie'
import { ActivityFeed, type SocketEvents } from './services/activity'

type Message = Record<string, unknown> & { action: string; nonce: string }

const NONCE = id(1)
const INSTALLATION = id(2)
const THREAD = id(3)

const person = (generation = 'g1', subject = 'uoa-ada'): SignedInSession => {
  const session = sessionOf({ generation })
  return { ...session, me: { ...session.me, auth: { ...session.me.auth, uoaSubject: subject } } as never }
}

const setUp = (options: { supported?: boolean; refuseGrant?: boolean } = {}) => {
  const messages: Message[] = []
  const sent: string[] = []
  let emit: (event: { message: string }) => void = () => {}
  let retired = 0
  const native: KelpieNative = {
    prepare: () => Promise.resolve(options.supported === false ? null : { protocolVersion: 1, nonce: NONCE }),
    receive: text => {
      const message = JSON.parse(text) as Message & { profile?: { session: string } }
      messages.push(message)
      if (message.action === 'openLocal') emit({ message: JSON.stringify({
        protocolVersion: 1, nonce: NONCE, requestId: id(9), session: message.profile?.session,
        action: 'connection', installationId: INSTALLATION,
      }) })
      return Promise.resolve()
    },
    retire: () => {
      retired += 1
      return Promise.resolve()
    },
    addListener: (_event, listener) => {
      emit = listener
      return { remove: () => {} }
    },
  }
  const faulted = faults()
  let session = person()
  let socket: SocketEvents | undefined
  let pending: unknown[] = []
  const context: CoreServiceContext = {
    session: () => session,
    navigation: { open: () => {}, back: () => {}, select: () => {} },
    onForeground: () => () => {},
    request: (path, init) => {
      sent.push(`${init?.method ?? 'GET'} ${path.split('?')[0] ?? ''}`)
      if (path.endsWith('/kelpie/session')) return Promise.resolve(options.refuseGrant
        ? answer({ code: 'NOPE' }, 403) : answer({
          issuer: 'https://id.example.com', subject: 'uoa-ada', session: 'a'.repeat(64), accessToken: 'token',
          expiresAt: 4_000_000_000, resource: 'https://api.example.com/api/kelpie/connect',
        }))
      if (init?.method === 'POST') {
        sent.push(JSON.stringify(init.body))
        return Promise.resolve(answer({ acknowledged: true }))
      }
      const requests = pending
      pending = []
      return Promise.resolve(answer({ requests }))
    },
  }
  let count = 0
  const feed = new ActivityFeed({
    apiOrigin: 'https://api.example.com', report: faulted.report, wait: () => settled(),
    socket: (_url, events) => {
      socket = events
      return { send: () => {}, close: () => {} }
    },
  })
  const host = new KelpieHost({
    native, feed, report: faulted.report,
    random: length => new Uint8Array(length).fill(++count), wait: () => settled(),
  })
  const actions = () => messages.map(message => message.action)
  return {
    host, context, actions, messages, sent, faulted, retired: () => retired,
    become: (next: SignedInSession) => { session = next },
    ask: (request: unknown) => {
      pending = [request]
      socket?.message(JSON.stringify({ type: 'subscribed' }))
    },
  }
}

const quiet = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn++) await settled()
}

test('opening shows the browser first and then lets the server authorise it', async () => {
  const { host, context, actions } = setUp()
  host.service.start(context)
  await host.open()
  await quiet()
  assert.deepEqual(actions(), ['openLocal', 'authorize'])
})

test('a refused grant leaves the browser open and takes the permission back', async () => {
  const { host, context, actions, faulted } = setUp({ refuseGrant: true })
  host.service.start(context)
  await host.open()
  await quiet()
  assert.deepEqual(actions(), ['openLocal', 'deauthorize'])
  assert.equal(faulted.messages().length, 1)
})

test('a device Kelpie cannot run on names no browser and says so when asked', async () => {
  const { host, context } = setUp({ supported: false })
  let changed = 0
  host.changes(() => { changed += 1 })
  host.service.start(context)
  assert.notEqual(host.clientId(), null)
  await quiet()
  assert.equal(host.clientId(), null)
  assert.equal(changed, 1)
  await assert.rejects(host.open())
})

test('another team keeps the browser without its permission, and signing out closes it', async () => {
  const { host, context, actions, become, retired } = setUp()
  const stop = host.service.start(context)
  await host.open()
  await quiet()
  stop()
  become(person('g2'))
  const again = host.service.start(context)
  await quiet()
  assert.deepEqual(actions(), ['openLocal', 'authorize', 'deauthorize'])
  assert.equal(retired(), 0)
  again()
  await quiet()
  assert.equal(retired(), 1)
})

test('an assistant asking from the open conversation gets this installation', async () => {
  const { host, context, sent, ask } = setUp()
  host.service.start(context)
  host.show('screen', THREAD)
  await quiet()
  ask({ id: id(4), clientId: host.clientId(), threadId: THREAD, expiresAt: '2099-01-01T00:00:00.000Z' })
  await quiet()
  assert.ok(sent.includes(JSON.stringify({ clientId: host.clientId(), status: 'ready', installationId: INSTALLATION })))
})
