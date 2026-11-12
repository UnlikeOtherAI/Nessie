import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { RealtimeReplayEvent, ThreadStreamEvent } from '@nessie/runtime'
import { parseChannelId, parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { createWsNotificationDelivery } from '../src/realtime/notification-delivery.js'
import type { ThreadSseConnection, UserSseConnection } from '../src/realtime/connection-types.js'

const fixture = (uoa = false) => {
  const organizationId = parseOrganizationId(randomUUID()), teamId = parseTeamId(randomUUID())
  const userId = parseUserId(randomUUID()), channelId = parseChannelId(randomUUID()), threadId = randomUUID()
  let clock = 0, member = true, teamMember = true, unavailable = false
  const frames: string[] = []
  const response = { write: (value: string) => { frames.push(value); return true }, once: () => undefined,
    end: () => undefined }
  const identity = { organizationId, teamId, userId, ...(uoa ? { uoaIdentity: {
    subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), tokenVersion: 1,
    assuranceCredentialId: randomUUID(),
  } } : {}) }
  const delivery = createWsNotificationDelivery({ now: () => clock,
    canAccessChannelEvent: async () => { if (unavailable) throw new Error('authority unavailable'); return member },
    entitlements: { resolveThreadChannelId: async () => channelId, canAccessOrganizationEvent: async () => teamMember,
      canAccessTeamEvent: async () => teamMember },
  })
  const thread: ThreadSseConnection = { kind: 'thread', threadId, channelId: null,
    viewer: identity, hydrating: false, lastSequence: 0, pending: [], response, saturated: false }
  const user: UserSseConnection = { ...identity, kind: 'user', channelIds: new Set([channelId]),
    scopes: [{ kind: 'channel', channelId }, { kind: 'team', organizationId, teamId }],
    pending: [], hydrating: false, lastEventId: 0n, response }
  delivery.threadSseConnections.add(thread)
  delivery.userSseConnections.add(user)
  const threadEvent = (sequence: number): ThreadStreamEvent => ({ threadId, sequence, event: 'stream.done',
    data: { content: 'PRIVATE_CONTENT_CANARY', messageId: randomUUID() } as ThreadStreamEvent['data'],
    ts: new Date().toISOString() })
  const userEvent = (id: bigint): RealtimeReplayEvent => ({ id, channelId, recipientUserId: null,
    eventType: 'message.new', payload: { type: 'event', event: 'message.new',
      data: { preview: 'PRIVATE_PREVIEW_CANARY' }, ts: new Date().toISOString() }, createdAt: new Date() })
  return { delivery, thread, user, frames, threadEvent, userEvent, channelId,
    revokeChannel: () => { member = false; clock += 5_001 },
    revokeTeam: () => { teamMember = false; clock += 5_001 },
    failAuthority: () => { unavailable = true; clock += 5_001 },
  }
}

for (const uoa of [false, true]) {
  test(`recovery and initial replay refuse revoked ${uoa ? 'UOA' : 'local'} conversation viewers`, async () => {
    const f = fixture(uoa)
    await f.delivery.deliverNotification({ kind: 'sse', ...f.threadEvent(1) })
    await f.delivery.deliverNotification({ kind: 'ws', eventId: '1', scopes: [{ kind: 'channel', channelId: f.channelId }],
      message: { type: 'event', event: 'message.new', data: { preview: 'allowed' }, ts: new Date().toISOString() } })
    assert.equal(f.frames.length, 2)
    f.frames.length = 0
    f.revokeChannel()
    const hydration = createConnectionHydration({ ...f.delivery, transport: {
      listThreadEvents: async () => [f.threadEvent(2)],
      listRealtimeEventsAfter: async () => ({ events: [f.userEvent(2n)], truncated: false }),
    } })
    await hydration.resyncRegisteredConnections()
    assert.deepEqual(f.frames, [])
    f.thread.hydrating = true
    f.user.hydrating = true
    await hydration.hydrateThreadConnection(f.thread)
    await hydration.hydrateUserConnection(f.user)
    assert.deepEqual(f.frames, [], 'no content canary reaches initial replay either')
  })
}

for (const failRead of [false, true]) {
  test(`pending buffers recheck revocation after ${failRead ? 'failed' : 'successful'} recovery read`, async () => {
    const f = fixture()
    const hydration = createConnectionHydration({ ...f.delivery, transport: {
      listThreadEvents: async () => {
        await f.delivery.deliverNotification({ kind: 'sse', ...f.threadEvent(2) })
        assert.equal(f.thread.pending.length, 1)
        f.revokeChannel()
        if (failRead) throw new Error('LISTEN replay unavailable')
        return []
      },
      listRealtimeEventsAfter: async () => ({ events: [], truncated: false }),
    } })
    await hydration.resyncRegisteredConnections()
    assert.deepEqual(f.frames, [])
    assert.equal(f.thread.pending.length, 0)
    assert.equal(f.thread.hydrating, false)
  })
}

test('a buffered user notification retains its audience until flush', async () => {
  const f = fixture()
  const hydration = createConnectionHydration({ ...f.delivery, transport: {
    listThreadEvents: async () => [],
    listRealtimeEventsAfter: async () => {
      await f.delivery.deliverNotification({ kind: 'ws', eventId: '2',
        scopes: [{ kind: 'channel', channelId: f.channelId }],
        message: { type: 'event', event: 'message.new', data: { preview: 'BUFFER_CANARY' }, ts: new Date().toISOString() },
      })
      assert.equal(f.user.pending.length, 1)
      f.revokeChannel()
      throw new Error('replay interrupted after buffering')
    },
  } })
  await hydration.resyncRegisteredConnections()
  assert.deepEqual(f.frames, [])
  assert.equal(f.user.pending.length, 0)
})

test('UOA team revocation closes replay and clears pending content', async () => {
  const f = fixture(true)
  f.user.pending.push(f.userEvent(2n))
  f.revokeTeam()
  await createConnectionHydration({ ...f.delivery, transport: {
    listThreadEvents: async () => [f.threadEvent(1)],
    listRealtimeEventsAfter: async () => ({ events: [f.userEvent(1n)], truncated: false }),
  } }).resyncRegisteredConnections()
  assert.deepEqual(f.frames, [])
  assert.equal(f.delivery.userSseConnections.size, 0)
  assert.equal(f.user.pending.length, 0)
})

test('authority failure never flushes pending content through the recovery error path', async () => {
  const f = fixture()
  f.thread.pending.push({ kind: 'sse', ...f.threadEvent(1) })
  f.failAuthority()
  await createConnectionHydration({ ...f.delivery, transport: {
    listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({ events: [], truncated: false }),
  } }).resyncRegisteredConnections()
  assert.deepEqual(f.frames, [])
  assert.equal(f.thread.pending.length, 0)
})

test('an anonymous thread registration cannot receive live or replayed content', async () => {
  const f = fixture()
  f.thread.viewer = null
  await f.delivery.deliverNotification({ kind: 'sse', ...f.threadEvent(1) })
  await createConnectionHydration({ ...f.delivery, transport: {
    listThreadEvents: async () => [f.threadEvent(2)],
    listRealtimeEventsAfter: async () => ({ events: [], truncated: false }),
  } }).resyncRegisteredConnections()
  assert.deepEqual(f.frames, [])
  assert.equal(f.delivery.threadSseConnections.size, 0)
})
