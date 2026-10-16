import assert from 'node:assert/strict'
import test from 'node:test'
import type { WsEventMessage } from '@nessie/runtime'
import { parseOrganizationId, parseUserId, type UoaSessionIdentity, type WsScope } from '@nessie/schemas'
import { createWsNotificationDelivery, type ThreadSseConnection, type UserSseConnection } from
  '../src/realtime/notification-delivery.js'
import { createWsDeliveryAuthorization } from '../src/realtime/ws-delivery-authorization.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

const organizationId = parseOrganizationId('70000000-0000-4000-8000-000000000701')
const userId = parseUserId('70000000-0000-4000-8000-000000000702')
const teamId = '70000000-0000-4000-8000-000000000703'
const channelId = '70000000-0000-4000-8000-000000000704'
const identity: UoaSessionIdentity = { organizationId: 'uoa-org', subject: 'uoa-person', teamId: 'uoa-team', tokenVersion: 3 }
const scopes: WsScope[] = [{ kind: 'user', organizationId, userId }]
const message: WsEventMessage = { type: 'event', event: 'alert.read', data: { userId, alertIds: [] },
  ts: new Date(0).toISOString() }
const deferred = () => {
  let resolve!: () => void
  return { promise: new Promise<void>((done) => { resolve = done }), release: () => resolve() }
}

// Mechanics at the declared entitlement collaborator. Actual UOA/SQL authority
// is proved separately; no fabricated route actor or permission override exists.
test('ordinary recipient-only WS/SSE reuse the original identity and bounded team proof', async () => {
  let now = 100
  let allowed = true
  let checks = 0
  const delivery = createWsNotificationDelivery({ now: () => now, entitlements: {
    canAccessTeamEvent: async (input) => {
      checks += 1
      assert.deepEqual(input.uoaIdentity, identity)
      assert.equal(input.organizationId, organizationId)
      assert.equal(input.userId, userId)
      return allowed && input.teamId === teamId && input.selectedTeamId === teamId
    },
  } })
  const frames: string[] = []
  const sent: WsEventMessage[] = []
  const connection: UserSseConnection = { kind: 'user', organizationId, userId, teamId, uoaIdentity: identity,
    scopes, channelIds: new Set(), hydrating: false, lastEventId: 0n, pending: [],
    response: { once: () => undefined, write: (frame) => { frames.push(frame); return true } } }
  delivery.userSseConnections.add(connection)
  delivery.wsConnections.add({ organizationId, userId, teamId, uoaIdentity: identity, scopes,
    send: (value) => { sent.push(value) } })
  for (let index = 0; index < 5_000; index += 1) await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(frames.length, 5_000)
  assert.equal(sent.length, 5_000)
  assert.equal(checks, 2, 'one team question per distinct connection, not per event')
  allowed = false
  now += REALTIME_ENTITLEMENT_TTL_MS + 1
  await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(frames.length, 5_000)
  assert.equal(sent.length, 5_000)
  assert.equal(checks, 4, 'retained org/recipient addressing cannot outlive team revocation')
})

test('missing selected team fails closed while auth control and unrelated routing avoid ordinary authority work', async () => {
  let checks = 0
  const revoked: string[] = []
  const delivery = createWsNotificationDelivery({ onSessionRevoked: (id) => { revoked.push(id) }, entitlements: {
    canAccessTeamEvent: async () => { checks += 1; return true },
  } })
  delivery.wsConnections.add({ organizationId, userId, scopes, send: () => assert.fail('missing team must not deliver') })
  await delivery.deliverNotification({ kind: 'ws', message, scopes })
  assert.equal(checks, 0)
  delivery.wsConnections.clear()
  delivery.wsConnections.add({ organizationId, userId, teamId, scopes, send: () => assert.fail('another user is not addressed') })
  await delivery.deliverNotification({ kind: 'ws', message, scopes: [{ kind: 'user', organizationId,
    userId: parseUserId('70000000-0000-4000-8000-000000000799') }] })
  assert.equal(checks, 0, 'cheap routing precedes any team/UOA lookup')
  await delivery.deliverNotification({ kind: 'auth', scopes: [], sessionId: 'revoked-session' })
  assert.deepEqual(revoked, ['revoked-session'])
  assert.equal(checks, 0)
})

test('retirement during team or channel proof neither writes nor starts a later thread resource check', async () => {
  for (const stage of ['team', 'channel'] as const) {
    const hold = deferred()
    let channelChecks = 0
    const authorization = createWsDeliveryAuthorization({ entitlements: {
      canAccessTeamEvent: async () => { if (stage === 'team') await hold.promise; return true },
    }, canAccessChannelEvent: async () => {
      channelChecks += 1
      if (stage === 'channel') await hold.promise
      return true
    } })
    const connection: ThreadSseConnection = { kind: 'thread', threadId: 'thread', channelId,
      viewer: { organizationId, userId, teamId, uoaIdentity: identity }, hydrating: false,
      lastSequence: 0, pending: [], saturated: false,
      response: { once: () => undefined, write: () => assert.fail('retired proof cannot write') } }
    const verdict = authorization.threadConnectionStillEntitled(connection)
    for (let index = 0; index < 8; index += 1) await Promise.resolve()
    authorization.disposeConnection(connection)
    hold.release()
    assert.equal(await verdict, false)
    assert.equal(channelChecks, stage === 'team' ? 0 : 1)
    assert.equal(await authorization.threadConnectionStillEntitled(connection), false)
    assert.equal(channelChecks, stage === 'team' ? 0 : 1, 'retired callbacks cannot recreate an authorization lifetime')
    const trusted = { ...connection, viewer: null }
    assert.equal(await authorization.threadConnectionStillEntitled(trusted), true, 'trusted internal path stays explicit')
  }
})
