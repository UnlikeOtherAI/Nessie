import assert from 'node:assert/strict'
import test from 'node:test'

import type { RealtimeNotificationPayload, WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import {
  createWsNotificationDelivery,
  type ThreadSseConnection,
  type UserSseConnection,
} from '../src/realtime/notification-delivery.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

/**
 * Revocation on an open connection.
 *
 * A socket is one request, so `authenticateRequest`'s "revocation takes effect
 * on the next request" promise expires the moment the stream opens. Channel and
 * dashboard scopes were already re-asked per delivery; thread streams,
 * organization scopes and agent scopes were authorized once at subscribe time
 * and never again. Each case below revokes access on a live connection and
 * asserts the very next event does not arrive.
 */

const ORGANIZATION_ID = '40000000-0000-4000-8000-000000000001'
const OTHER_ORGANIZATION_ID = '40000000-0000-4000-8000-000000000002'
const USER_ID = '40000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '40000000-0000-4000-8000-000000000004'
const THREAD_ID = '40000000-0000-4000-8000-000000000005'
const AGENT_ID = '40000000-0000-4000-8000-000000000006'

const wsMessage: WsEventMessage = {
  data: {},
  event: 'agent.updated',
  ts: new Date(0).toISOString(),
  type: 'event',
}

const threadEvent = (sequence: number): RealtimeNotificationPayload => ({
  data: { text: 'chunk' },
  event: 'stream.delta',
  kind: 'sse',
  sequence,
  threadId: THREAD_ID,
} as unknown as RealtimeNotificationPayload)

const createClock = () => {
  let value = 1_000
  return {
    now: () => value,
    advancePastTtl: () => {
      value += REALTIME_ENTITLEMENT_TTL_MS + 1
    },
  }
}

const createThreadConnection = (written: string[]): ThreadSseConnection => ({
  kind: 'thread',
  channelId: null,
  hydrating: false,
  lastSequence: 0,
  pending: [],
  response: {
    once: () => undefined,
    write: (chunk: string) => {
      written.push(chunk)
      return true
    },
  },
  saturated: false,
  threadId: THREAD_ID,
  viewer: { organizationId: ORGANIZATION_ID, userId: USER_ID },
})

test('a revoked channel member stops receiving that thread stream on the next event', async () => {
  const clock = createClock()
  let channelAccess = true
  let channelChecks = 0
  let threadResolutions = 0
  const { deliverNotification, threadSseConnections } = createWsNotificationDelivery({
    canAccessChannelEvent: async (request) => {
      channelChecks += 1
      assert.equal(request.channelId, CHANNEL_ID)
      assert.equal(request.userId, USER_ID)
      return channelAccess
    },
    entitlements: {
      resolveThreadChannelId: async (threadId) => {
        threadResolutions += 1
        assert.equal(threadId, THREAD_ID)
        return CHANNEL_ID
      },
    },
    now: clock.now,
  })

  const written: string[] = []
  threadSseConnections.add(createThreadConnection(written))

  await deliverNotification(threadEvent(1))
  assert.equal(written.length, 1, 'a member receives the stream')

  // A token-by-token burst inside one TTL window costs a single membership
  // query, which is what makes a per-event check affordable on this lane.
  await deliverNotification(threadEvent(2))
  await deliverNotification(threadEvent(3))
  assert.equal(written.length, 3)
  assert.equal(channelChecks, 1, 'the burst collapses into one entitlement query')

  // Removed from the private channel mid-stream.
  channelAccess = false
  clock.advancePastTtl()

  await deliverNotification(threadEvent(4))
  assert.equal(written.length, 3, 'delivery stops on the next event, not at reconnect')
  assert.equal(channelChecks, 2)
  assert.equal(threadResolutions, 1, 'a thread does not change channels — resolved once')
})

test('an organization scope is re-checked at delivery, not only at subscribe', async () => {
  const clock = createClock()
  let membershipActive = true
  const scopes: WsScope[] = [
    { kind: 'organization', organizationId: ORGANIZATION_ID } as WsScope,
  ]
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: {
      canAccessOrganizationEvent: async (request) => {
        assert.equal(request.organizationId, ORGANIZATION_ID)
        assert.equal(request.userId, USER_ID)
        return membershipActive
      },
    },
    now: clock.now,
  })

  const sent: WsEventMessage[] = []
  wsConnections.add({
    organizationId: ORGANIZATION_ID,
    scopes,
    send: (message) => sent.push(message),
    userId: USER_ID,
  })

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes })
  assert.equal(sent.length, 1)

  // Deactivating a membership revokes refresh families and auth sessions but
  // closes no socket; this check is what ends the feed.
  membershipActive = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes })
  assert.equal(sent.length, 1, 'a deactivated member stops receiving org-scoped events')
})

test('an agent scope is re-checked against agent visibility at delivery', async () => {
  const clock = createClock()
  let visible = true
  const scopes: WsScope[] = [{ kind: 'agent', agentId: AGENT_ID } as WsScope]
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: {
      canAccessAgentEvent: async (request) => {
        assert.equal(request.agentId, AGENT_ID)
        assert.equal(request.organizationId, ORGANIZATION_ID)
        return visible
      },
    },
    now: clock.now,
  })

  const sent: WsEventMessage[] = []
  wsConnections.add({
    organizationId: ORGANIZATION_ID,
    scopes,
    send: (message) => sent.push(message),
    userId: USER_ID,
  })

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes })
  assert.equal(sent.length, 1)

  visible = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes })
  assert.equal(sent.length, 1, 'an agent that stopped being visible stops streaming')
})

test('an organization scope from another tenant never delivers', async () => {
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: {
      canAccessOrganizationEvent: async () => true,
    },
  })

  const sent: WsEventMessage[] = []
  wsConnections.add({
    organizationId: ORGANIZATION_ID,
    scopes: [{ kind: 'organization', organizationId: ORGANIZATION_ID } as WsScope],
    send: (message) => sent.push(message),
    userId: USER_ID,
  })

  await deliverNotification({
    kind: 'ws',
    message: wsMessage,
    scopes: [{ kind: 'organization', organizationId: OTHER_ORGANIZATION_ID } as WsScope],
  })

  assert.equal(sent.length, 0)
})

/**
 * The same gate, on the two lanes that were not using it.
 *
 * Channel and dashboard entitlements were re-asked with a query *per event* on
 * the user-SSE and WS lanes, while the thread lane's identical question already
 * went through the per-connection gate. That is per-message work on the path a
 * replica drain hits hardest: every client the drained replica held reconnects
 * to a survivor and replays at once. These tests pin both halves of the
 * bargain — the burst collapses to one query, and a revocation still lands one
 * window later rather than at reconnect.
 */

const channelScopes: WsScope[] = [{ kind: 'channel', channelId: CHANNEL_ID } as WsScope]

const createUserConnection = (written: string[]): UserSseConnection => ({
  kind: 'user',
  channelIds: new Set([CHANNEL_ID]),
  hydrating: false,
  lastEventId: 0n,
  organizationId: ORGANIZATION_ID,
  pending: [],
  response: {
    once: () => undefined,
    write: (chunk: string) => {
      written.push(chunk)
      return true
    },
  },
  scopes: [...channelScopes, { kind: 'user', organizationId: ORGANIZATION_ID, userId: USER_ID }],
  userId: USER_ID,
})

test('a user stream burst costs one channel query, and still stops on revocation', async () => {
  const clock = createClock()
  let channelAccess = true
  let channelChecks = 0
  const { deliverNotification, userSseConnections } = createWsNotificationDelivery({
    canAccessChannelEvent: async (request) => {
      channelChecks += 1
      assert.equal(request.channelId, CHANNEL_ID)
      assert.equal(request.userId, USER_ID)
      assert.equal(request.organizationId, ORGANIZATION_ID)
      return channelAccess
    },
    now: clock.now,
  })

  const written: string[] = []
  userSseConnections.add(createUserConnection(written))

  for (let event = 0; event < 6; event += 1) {
    await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  }

  assert.equal(written.length, 6, 'a member receives the whole re-hydration burst')
  assert.equal(channelChecks, 1, 'the burst collapses into one entitlement query')

  // Removed from the private channel mid-stream.
  channelAccess = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(written.length, 6, 'delivery stops one window later, not at reconnect')
  assert.equal(channelChecks, 2)
})

test('a ws burst costs one channel query, and still stops on revocation', async () => {
  const clock = createClock()
  let channelAccess = true
  let channelChecks = 0
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    canAccessChannelEvent: async () => {
      channelChecks += 1
      return channelAccess
    },
    now: clock.now,
  })

  const sent: WsEventMessage[] = []
  wsConnections.add({
    organizationId: ORGANIZATION_ID,
    scopes: channelScopes,
    send: (message) => sent.push(message),
    userId: USER_ID,
  })

  for (let event = 0; event < 6; event += 1) {
    await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  }

  assert.equal(sent.length, 6)
  assert.equal(channelChecks, 1, 'the burst collapses into one entitlement query')

  channelAccess = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(sent.length, 6, 'a revoked member stops within one window')
  assert.equal(channelChecks, 2)
})

/**
 * Deactivation on the channel lanes.
 *
 * Deactivating a member revokes refresh families but leaves `ChannelMember`
 * rows as history, and the channel predicate (`getVisibleChannel`) asks only
 * "public, or a member". So a deactivated person's open WS, user-SSE or thread
 * stream kept every channel event — the organization lane was the only one that
 * checked the membership row. Each lane below keeps channel access granted and
 * deactivates the organization membership mid-connection.
 */
const deactivationGates = (clock: ReturnType<typeof createClock>) => {
  const state = { active: true, organizationChecks: 0 }
  return {
    state,
    options: {
      canAccessChannelEvent: async () => true,
      entitlements: {
        canAccessOrganizationEvent: async (request: { organizationId: string; userId: string }) => {
          state.organizationChecks += 1
          assert.equal(request.organizationId, ORGANIZATION_ID)
          assert.equal(request.userId, USER_ID)
          return state.active
        },
        resolveThreadChannelId: async () => CHANNEL_ID,
      },
      now: clock.now,
    },
  }
}

test('a deactivated member stops receiving channel events on a ws connection', async () => {
  const clock = createClock()
  const { options, state } = deactivationGates(clock)
  const { deliverNotification, wsConnections } = createWsNotificationDelivery(options)

  const sent: WsEventMessage[] = []
  wsConnections.add({
    organizationId: ORGANIZATION_ID,
    scopes: channelScopes,
    send: (message) => sent.push(message),
    userId: USER_ID,
  })

  for (let event = 0; event < 4; event += 1) {
    await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  }
  assert.equal(sent.length, 4)
  assert.equal(state.organizationChecks, 1, 'the membership check shares the channel gate window')

  state.active = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(sent.length, 4, 'a deactivated member kept a channel feed on an open socket')
})

test('a deactivated member stops receiving channel events on a user stream', async () => {
  const clock = createClock()
  const { options, state } = deactivationGates(clock)
  const { deliverNotification, userSseConnections } = createWsNotificationDelivery(options)

  const written: string[] = []
  userSseConnections.add(createUserConnection(written))

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(written.length, 1)

  state.active = false
  clock.advancePastTtl()

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(written.length, 1, 'a deactivated member kept a channel feed on an open user stream')
})

test('a deactivated member stops receiving a thread stream', async () => {
  const clock = createClock()
  const { options, state } = deactivationGates(clock)
  const { deliverNotification, threadSseConnections } = createWsNotificationDelivery(options)

  const written: string[] = []
  threadSseConnections.add(createThreadConnection(written))

  await deliverNotification(threadEvent(1))
  await deliverNotification(threadEvent(2))
  assert.equal(written.length, 2)
  assert.equal(state.organizationChecks, 1)

  state.active = false
  clock.advancePastTtl()

  await deliverNotification(threadEvent(3))
  assert.equal(written.length, 2, 'a deactivated member kept an open thread stream')
})

test('caching the entitlement does not cache the subscription', async () => {
  const clock = createClock()
  let channelChecks = 0
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    canAccessChannelEvent: async () => {
      channelChecks += 1
      return true
    },
    now: clock.now,
  })

  const sent: WsEventMessage[] = []
  const connection = {
    organizationId: ORGANIZATION_ID,
    scopes: channelScopes,
    send: (message: WsEventMessage) => sent.push(message),
    userId: USER_ID,
  }
  wsConnections.add(connection)

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(sent.length, 1)
  assert.equal(channelChecks, 1)

  // What `setWsScopes` changes (api/src/routes/activity.ts) is the connection's
  // declared subscription, never the entitlement. The clock deliberately does
  // not move: the gate is still warm, and the event must be dropped anyway.
  connection.scopes = []

  await deliverNotification({ kind: 'ws', message: wsMessage, scopes: channelScopes })
  assert.equal(sent.length, 1, 'an unsubscribed scope stops delivering on the next event')
  assert.equal(channelChecks, 1, 'and the declared-scope match answered without a query')
})

test('recovery reauthorizes durable and buffered channel rows and preserves other recipients in order', async () => {
  const delivery = createWsNotificationDelivery({
    canAccessChannelEvent: async () => false,
    entitlements: { resolveThreadChannelId: async () => CHANNEL_ID },
  })
  const written: string[] = []
  const user = createUserConnection(written)
  const thread = createThreadConnection(written)
  delivery.threadSseConnections.add(thread)
  delivery.userSseConnections.add(user)
  const row = (id: bigint, recipientUserId: string | null) => ({
    id, channelId: recipientUserId ? null : CHANNEL_ID, recipientUserId,
    payload: wsMessage, eventType: wsMessage.event, createdAt: new Date(0),
  })
  user.pending = [{ ...row(3n, null), scopes: channelScopes }, row(4n, USER_ID)]
  thread.pending = [{ kind: 'sse', event: 'stream.done', threadId: THREAD_ID,
    sequence: 1, ts: wsMessage.ts, data: {} } as ThreadSseConnection['pending'][number]]
  const hydration = createConnectionHydration({
    ...delivery, canReadThread: delivery.threadConnectionStillEntitled,
    transport: { listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({
      events: [row(1n, null), row(2n, USER_ID)], truncated: false,
    }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.deepEqual(written.map(frame => frame.split('\n')[0]), ['id: 2', 'id: 4'])
  assert.equal(user.lastEventId, 4n)
  assert.equal(delivery.threadSseConnections.size, 0)
})

test('revocation retires only streams from the named login, including a check already in flight', async () => {
  let release!: (value: boolean) => void
  let entered!: () => void
  const checking = new Promise<void>(resolve => { entered = resolve })
  const delivery = createWsNotificationDelivery({
    isSessionActive: async () => { entered(); return new Promise<boolean>(resolve => { release = resolve }) },
    onSessionRevoked: () => undefined,
  })
  const first = createUserConnection([])
  const second = createUserConnection([])
  const thread = createThreadConnection([])
  first.sessionId = thread.sessionId = 'first'
  second.sessionId = 'second'
  delivery.userSseConnections.add(first)
  delivery.userSseConnections.add(second)
  delivery.threadSseConnections.add(thread)
  const pending = delivery.sessions.admits(first)
  await checking
  await delivery.deliverNotification({ kind: 'auth', sessionId: 'first', scopes: [] })
  release(true)
  assert.equal(await pending, false)
  assert.deepEqual([...delivery.userSseConnections], [second])
  assert.equal(delivery.threadSseConnections.size, 0)
})

test('recovery checks the durable login after a missed broadcast before replaying any rows', async () => {
  let active = true
  const delivery = createWsNotificationDelivery({ isSessionActive: async () => active })
  const written: string[] = []
  const user = createUserConnection(written)
  const thread = createThreadConnection(written)
  thread.sessionId = user.sessionId = 'fixture-login'
  delivery.userSseConnections.add(user)
  delivery.threadSseConnections.add(thread)
  assert.equal(await delivery.sessions.admits(user), true)
  assert.equal(await delivery.sessions.admits(thread), true)
  active = false
  const hydration = createConnectionHydration({
    ...delivery, canReadThread: delivery.threadConnectionStillEntitled,
    transport: { listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({
      events: [{ id: 1n, channelId: null, recipientUserId: USER_ID, eventType: wsMessage.event,
        createdAt: new Date(0), payload: wsMessage }], truncated: false,
    }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.deepEqual(written, [])
  assert.equal(delivery.threadSseConnections.size, 0)
  assert.equal(delivery.userSseConnections.size, 0)
})

test('approval visibility gates both live transports and durable replay', async () => {
  const approvalId = '40000000-0000-4000-8000-000000000007'
  const teamId = '40000000-0000-4000-8000-000000000008'
  let allowed = true
  const delivery = createWsNotificationDelivery({ entitlements: {
    canAccessApprovalEvent: async input => allowed && input.approvalId === approvalId
      && input.userId === USER_ID && input.organizationId === ORGANIZATION_ID && input.teamId === teamId,
  } })
  const frames: string[] = []
  const connection = { ...createUserConnection(frames), teamId }
  delivery.userSseConnections.add(connection)
  delivery.wsConnections.add({ ...connection, close: () => undefined, send: message => frames.push(message.event) })
  const messages: WsEventMessage[] = [
    { ...wsMessage, event: 'approval.needed', data: { taskId: THREAD_ID, agentId: AGENT_ID,
      approvalId, reason: 'Review the draft', action: 'tool.invoke' } },
    { ...wsMessage, event: 'approval.resolved', data: { taskId: THREAD_ID, approvalId,
      resolvedAt: wsMessage.ts, outcome: 'approved' } },
  ]
  for (const message of messages) {
    const row = { id: 1n, eventType: message.event, channelId: CHANNEL_ID, recipientUserId: null,
      createdAt: new Date(0), payload: message }
    allowed = true
    await delivery.deliverNotification({ kind: 'ws', message, scopes: channelScopes })
    assert.equal(frames.length, 2)
    assert.equal(await delivery.canReadUserReplay(connection, row), true)
    allowed = false
    await delivery.deliverNotification({ kind: 'ws', message, scopes: channelScopes })
    assert.equal(frames.length, 2)
    assert.equal(await delivery.canReadUserReplay(connection, row), false)
    frames.length = 0
  }
})

test('logout closes the activity socket and document stream belonging to that login', async () => {
  const ended: string[] = []
  const delivery = createWsNotificationDelivery({
    isSessionActive: async () => true,
    onSessionRevoked: () => undefined,
  })
  for (const sessionId of ['first', 'second']) {
    delivery.wsConnections.add({ organizationId: ORGANIZATION_ID, userId: USER_ID, sessionId, scopes: [],
      close: () => ended.push('ws-' + sessionId), send: () => undefined })
    delivery.documentConnections.add({ kind: 'document', pageId: CHANNEL_ID, spaceId: THREAD_ID,
      organizationId: ORGANIZATION_ID, userId: USER_ID, sessionId, clientId: sessionId, saturated: false,
      response: { once: () => undefined, write: () => true, end: () => ended.push('document-' + sessionId) } })
  }
  await delivery.deliverNotification({ kind: 'auth', scopes: [], sessionId: 'first' })
  assert.deepEqual(ended.sort(), ['document-first', 'ws-first'])
  assert.deepEqual([...delivery.wsConnections].map(c => c.sessionId), ['second'])
  assert.deepEqual([...delivery.documentConnections].map(c => c.sessionId), ['second'])
})
