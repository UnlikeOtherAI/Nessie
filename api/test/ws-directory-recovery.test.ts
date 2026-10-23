import assert from 'node:assert/strict'
import test from 'node:test'
import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'
import { createWsDirectoryRecovery } from '../src/realtime/ws-directory-recovery.js'
import type { WsConnection } from '../src/realtime/notification-delivery.js'
import type { RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'

const message = (subject: string): WsEventMessage => ({ type: 'event', event: 'directory.updated',
  data: { kind: 'person', id: subject }, ts: new Date(0).toISOString() })
const row = (id: bigint): RealtimeReplayEvent => ({ id, channelId: null, recipientUserId: null,
  teamId: 'team', eventType: 'directory.updated', payload: message(`person-${id}`), createdAt: new Date(0) })
const fixture = () => {
  const sent: WsEventMessage[] = [], closed: number[] = []
  const connection: WsConnection = { organizationId: 'org', teamId: 'team', userId: 'user',
    directoryEventId: 1n, scopes: [{ kind: 'team', organizationId: 'org', teamId: 'team' }],
    send: value => sent.push(value), close: code => closed.push(code) }
  return { connection, connections: new Set([connection]), sent, closed }
}

test('directory recovery repairs only the selected team and merges notifications received during replay', async () => {
  const state = fixture()
  const reads: bigint[] = [], invalidated: string[] = []
  const recovery = createWsDirectoryRecovery({ connections: state.connections, canReadTeam: async () => true,
    invalidateDisplays: async id => { invalidated.push(id) }, readAfter: async input => {
      assert.equal(input.organizationId, 'org')
      assert.equal(input.teamId, 'team')
      reads.push(input.afterEventId)
      if (reads.length === 1) {
        state.connection.directoryPending?.push({ eventId: 4n, message: message('person-4') })
        return { events: [row(2n)], truncated: true }
      }
      state.connection.directoryPending?.push({ eventId: 3n, message: message('person-3') })
      return { events: [row(3n)], truncated: false }
    } })
  await recovery.recoverAll()
  assert.deepEqual(reads, [1n, 2n])
  assert.deepEqual(invalidated, ['org'])
  assert.deepEqual(state.sent, [message('person-2'), message('person-3'), message('person-4')])
  assert.equal(state.connection.directoryEventId, 4n)
  assert.deepEqual(state.closed, [])
})

test('revoked and unsubscribed sockets receive no directory replay', async () => {
  const state = fixture()
  let reads = 0
  const recovery = createWsDirectoryRecovery({ connections: state.connections, canReadTeam: async () => false,
    invalidateDisplays: async () => {}, readAfter: async () => {
      reads += 1
      return { events: [row(2n)], truncated: false }
    } })
  await recovery.recoverAll()
  assert.equal(reads, 0)
  assert.deepEqual(state.sent, [])
  assert.deepEqual(state.closed, [1008])
  const unsubscribed = fixture()
  unsubscribed.connection.scopes = []
  await createWsDirectoryRecovery({ connections: unsubscribed.connections, canReadTeam: async () => true,
    invalidateDisplays: async () => {}, readAfter: async () => { assert.fail('Unsubscribed team'); } }).recoverAll()
})

test('replay failure closes the socket for recovery instead of advancing past the missing events', async () => {
  const state = fixture()
  await createWsDirectoryRecovery({ connections: state.connections, canReadTeam: async () => true,
    invalidateDisplays: async () => {}, readAfter: async () => { throw new Error('database unavailable') } }).recoverAll()
  assert.equal(state.connection.directoryEventId, 1n)
  assert.deepEqual(state.closed, [1012])
  assert.equal(state.connections.size, 0)
})

test('a team withdrawal or closed socket during a replay read sends no references', async () => {
  for (const transition of ['withdrawn', 'closed'] as const) {
    const state = fixture()
    let entitled = true
    await createWsDirectoryRecovery({ connections: state.connections, canReadTeam: async () => entitled,
      invalidateDisplays: async () => {}, readAfter: async () => {
        if (transition === 'withdrawn') entitled = false
        else state.connections.delete(state.connection)
        return { events: [row(2n)], truncated: false }
      } }).recoverAll()
    assert.deepEqual(state.sent, [])
    assert.equal(state.connection.directoryEventId, 1n)
    assert.deepEqual(state.closed, transition === 'withdrawn' ? [1008] : [])
    assert.equal(state.connections.size, 0)
  }
})

test('registration retains an initializing change and does not resurrect a closed socket', async () => {
  const { initializeWsDirectoryCursor } = await import('../src/realtime/ws-directory-registration.js')
  const state = fixture()
  let release!: (cursor: bigint) => void
  initializeWsDirectoryCursor(state.connection, state.connections, () => new Promise(resolve => { release = resolve }))
  await Promise.resolve()
  assert.equal(state.connection.directoryInitializing, true)
  const delivery = createWsNotificationDelivery({})
  delivery.wsConnections.add(state.connection)
  state.connection.scopes = []
  await delivery.deliverNotification({ kind: 'ws', eventId: '2', message: message('person-2'),
    scopes: [{ kind: 'team', organizationId: 'org', teamId: 'team' }] })
  assert.deepEqual(state.sent, [])
  assert.equal(state.connection.directoryPending?.length, 1)
  state.connection.scopes = [{ kind: 'team', organizationId: 'org', teamId: 'team' }]
  release(2n)
  await state.connection.directoryReady
  assert.equal(state.connection.directoryEventId, 1n)
  await createWsDirectoryRecovery({ connections: state.connections, canReadTeam: async () => true,
    invalidateDisplays: async () => {}, readAfter: async input => {
      assert.equal(input.afterEventId, 1n)
      return { events: [row(2n)], truncated: false }
    } }).recover(state.connection)
  assert.deepEqual(state.sent, [message('person-2')])

  const closed = fixture()
  initializeWsDirectoryCursor(closed.connection, closed.connections,
    () => new Promise(resolve => { release = resolve }))
  await Promise.resolve()
  closed.connections.delete(closed.connection)
  release(9n)
  await closed.connection.directoryReady
  assert.equal(closed.connections.size, 0)
  assert.equal(closed.connection.directoryEventId, 1n)
})

test('a failed cursor query is handled for synchronous registration callers', async () => {
  const { initializeWsDirectoryCursor } = await import('../src/realtime/ws-directory-registration.js')
  const state = fixture()
  initializeWsDirectoryCursor(state.connection, state.connections, async () => { throw new Error('offline') })
  await state.connection.directoryReady
  assert.deepEqual(state.closed, [1012])
  assert.equal(state.connections.size, 0)
})
