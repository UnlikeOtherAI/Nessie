import assert from 'node:assert/strict'
import test from 'node:test'
import { createRealtimeDeliveryRouting, type RealtimeReplayEvent } from '@nessie/runtime'
import { parseChannelId, parseOrganizationId, parseRunId, parseUserId, type WsScope } from '@nessie/schemas'
import { createWsNotificationDelivery, type ThreadSseConnection,
  type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'

// Channel/ordering mechanics assume this explicitly admitted local team.
// Fresh team authority itself is proved by the selected-team delivery gate.
const fixtureTeamId = '70000000-0000-4000-8000-000000000907'

const org = parseOrganizationId('70000000-0000-4000-8000-000000000001')
const user = parseUserId('70000000-0000-4000-8000-000000000002')
const first = parseChannelId('70000000-0000-4000-8000-000000000003')
const second = parseChannelId('70000000-0000-4000-8000-000000000004')
const scopes: WsScope[] = [{ kind: 'organization', organizationId: org }, { kind: 'channel', channelId: first }]
const message = (id: number) => ({ type: 'event' as const, event: 'message.new',
  ts: new Date(0).toISOString(), data: { preview: `private-${id}` } })
const event = (id: number, audience = scopes): RealtimeReplayEvent => ({
  id: BigInt(id), channelId: first, recipientUserId: null, eventType: 'message.new',
  createdAt: new Date(0), payload: message(id), deliveryRouting: createRealtimeDeliveryRouting(audience),
})
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const fixture = (options: Parameters<typeof createWsNotificationDelivery>[0] = {}) => {
  const frames: string[] = []
  const delivery = createWsNotificationDelivery({ ...options, entitlements: { canAccessTeamEvent: async ({ teamId, selectedTeamId }) =>
        teamId === fixtureTeamId && selectedTeamId === fixtureTeamId, ...options.entitlements } })
  const connection: UserSseConnection = {
    teamId: fixtureTeamId,
    kind: 'user', userId: user, organizationId: org, channelIds: new Set([first]),
    scopes, hydrating: true, lastEventId: 0n, pending: [],
    response: { once: () => undefined, write: (chunk) => { frames.push(chunk); return true } },
  }
  delivery.userSseConnections.add(connection)
  let history: RealtimeReplayEvent[] = []
  const reads: bigint[] = []
  const hydration = createConnectionHydration({ ...delivery, transport: {
    listThreadEvents: async () => [],
    listRealtimeEventsAfter: async ({ afterEventId }) => {
      reads.push(afterEventId)
      return { events: history.filter((row) => row.id > afterEventId), truncated: false }
    },
  } })
  return { ...delivery, ...hydration, connection, frames, reads,
    history: (rows: RealtimeReplayEvent[]) => { history = rows } }
}

test('replay requires every original channel scope and coalesces unknown legacy recovery without body or id', async () => {
  const f = fixture({ canAccessChannelEvent: async ({ channelId }) => channelId === first })
  const unknown = { ...event(3), deliveryRouting: null }
  f.history([event(1), event(2, [...scopes, { kind: 'channel', channelId: second }]), unknown,
    { ...event(4), deliveryRouting: null }])
  await f.hydrateUserConnection(f.connection)
  assert.equal(f.frames.filter((frame) => frame.includes('event: realtime.gap')).length, 1)
  assert.equal(f.frames.some((frame) => frame.includes('private-2') || frame.includes('private-3')
    || frame.includes('private-4')), false)
  assert.ok(f.frames[0]?.startsWith('id: 1\n'))
  assert.equal(f.connection.lastEventId, 1n)
  assert.equal(f.connection.scannedEventId, 4n, 'scan position is internal, separate from delivered progress')
  await f.resyncRegisteredConnections()
  assert.equal(f.reads.at(-1), 4n, 'LISTEN recovery must not repeatedly read a withheld prefix')
})

test('queued events retain the full audience and recheck revocation through the same five-second gate', async () => {
  let now = 0
  let allowed = true
  let checks = 0
  const f = fixture({ now: () => now, canAccessChannelEvent: async () => { checks += 1; return allowed } })
  f.history([event(1)])
  await f.hydrateUserConnection(f.connection)
  assert.equal(checks, 1)
  allowed = false
  now = 5_001
  f.connection.hydrating = true
  await f.deliverNotification({ kind: 'ws', eventId: '2', message: message(2), scopes })
  assert.equal(f.connection.pending.length, 1, 'original audience is queued before async checks')
  assert.deepEqual(f.connection.pending[0]?.deliveryRouting, createRealtimeDeliveryRouting(scopes))
  await f.finishUserHydration(f.connection)
  assert.equal(checks, 2)
  assert.equal(f.frames.some((frame) => frame.includes('private-2')), false)
  assert.equal(f.connection.lastEventId, 1n)
})

test('live authorization is serialized, unrelated audiences stay out, and retired sockets receive no late write', async () => {
  const hold = deferred()
  let calls = 0
  let revoked = ''
  const f = fixture({ canAccessChannelEvent: async () => { calls += 1; await hold.promise; return true },
    onSessionRevoked: (id) => { revoked = id } })
  f.connection.hydrating = false
  const one = f.deliverNotification({ kind: 'ws', eventId: '1', message: message(1), scopes })
  const two = f.deliverNotification({ kind: 'ws', eventId: '2', message: message(2), scopes })
  await f.deliverNotification({ kind: 'ws', eventId: '3', message: message(3), scopes: [
    { kind: 'user', organizationId: org, userId: parseUserId('70000000-0000-4000-8000-000000000099') },
  ] })
  await f.deliverNotification({ kind: 'auth', sessionId: 'essential-revocation', scopes: [] })
  assert.equal(revoked, 'essential-revocation', 'auth control never waits behind content authorization')
  assert.equal(f.connection.pending.length, 0)
  hold.resolve()
  await Promise.all([one, two])
  assert.deepEqual(f.frames.map((frame) => frame.split('\n')[0]), ['id: 1', 'id: 2'])
  assert.equal(calls, 1)
  const late = deferred()
  const retired = fixture({ canAccessChannelEvent: async () => { await late.promise; return true } })
  retired.connection.hydrating = false
  const pending = retired.deliverNotification({ kind: 'ws', eventId: '1', message: message(1), scopes })
  retired.userSseConnections.delete(retired.connection)
  late.resolve()
  await pending
  assert.deepEqual(retired.frames, [])
})

test('an old idless publisher survives hydration and retains no fabricated cursor', async () => {
  const f = fixture()
  const userScopes: WsScope[] = [{ kind: 'user', organizationId: org, userId: user }]
  f.connection.scopes = userScopes
  await f.deliverNotification({ kind: 'ws', message: message(1), scopes: userScopes })
  assert.equal(f.connection.pendingLive?.length, 1)
  await f.finishUserHydration(f.connection)
  assert.equal(f.frames.length, 1)
  assert.equal(f.frames[0]?.includes('id:'), false)
  assert.equal(f.connection.lastEventId, 0n)
})

test('executor replay checks current resource custody on every event just like live delivery', async () => {
  let checks = 0
  const f = fixture({ entitlements: { canAccessExecutorEvent: async () => { checks += 1; return false } } })
  const executorMessage = { type: 'event' as const, event: 'executor.status.changed', ts: new Date().toISOString(),
    data: { executorId: '70000000-0000-4000-8000-000000000005', status: 'online', lastSeenAt: null,
      statusDetail: null, updatedAt: new Date().toISOString(), removed: false } }
  const row = { ...event(1), eventType: executorMessage.event, payload: executorMessage }
  const result = await f.deliverUserReplayEvent(f.connection, row)
  assert.equal(result, 'denied')
  assert.deepEqual(f.frames, [])
  await f.deliverUserReplayEvent(f.connection, { ...row, id: 2n })
  assert.equal(checks, 2, 'each valid executor envelope must consult current resource authority, even inside the team TTL')
})

test('thread live checks serialize before watermarks', async () => {
  const hold = deferred()
  const frames: string[] = []
  const f = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async ({ teamId, selectedTeamId }) =>
        teamId === fixtureTeamId && selectedTeamId === fixtureTeamId }, canAccessChannelEvent: async () => { await hold.promise; return true } })
  const connection: ThreadSseConnection = { kind: 'thread', threadId: 'thread', channelId: first,
    viewer: {
    teamId: fixtureTeamId, userId: user, organizationId: org }, hydrating: false, pending: [], lastSequence: 0,
    saturated: false, response: { once: () => undefined, write: (chunk) => { frames.push(chunk); return true } } }
  f.threadSseConnections.add(connection)
  const one = f.deliverNotification({ kind: 'sse', event: 'stream.delta', sequence: 1, threadId: 'thread',
    data: { runId: parseRunId('70000000-0000-4000-8000-000000000006'), content: 'one' }, ts: new Date().toISOString() })
  const two = f.deliverNotification({ kind: 'sse', event: 'stream.delta', sequence: 2, threadId: 'thread',
    data: { runId: parseRunId('70000000-0000-4000-8000-000000000006'), content: 'two' }, ts: new Date().toISOString() })
  hold.resolve()
  await Promise.all([one, two])
  assert.deepEqual(frames.map((frame) => frame.split('\n')[0]), ['id: 1', 'id: 2'])
})
