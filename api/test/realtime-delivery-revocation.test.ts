import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'

import type { RealtimeNotificationPayload, ThreadStreamEvent, WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import {
  createWsNotificationDelivery,
  type ThreadSseConnection,
  type UserSseConnection,
} from '../src/realtime/notification-delivery.js'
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
  scopes: channelScopes,
  userId: USER_ID,
})

test('upstream revocation gates both user-targeted notifications and LISTEN recovery on an existing stream', async () => {
  const clock = createClock()
  const uoaIdentity = { subject: 'person', organizationId: 'org-uoa', teamId: 'team-uoa', tokenVersion: 4 }
  let live = true
  let ended = 0
  const written: string[] = []
  const delivery = createWsNotificationDelivery({
    now: clock.now,
    entitlements: { canAccessOrganizationEvent: async (viewer) => {
      assert.deepEqual(viewer.uoaIdentity, uoaIdentity)
      assert.equal(viewer.teamId, 'selected-team')
      return live
    } },
  })
  const connection = { ...createUserConnection(written), teamId: 'selected-team', uoaIdentity,
    response: { write: (chunk: string) => { written.push(chunk); return true },
      once: () => undefined, end: () => { ended += 1 } },
    scopes: [{ kind: 'user' as const, organizationId: ORGANIZATION_ID, userId: USER_ID }] }
  delivery.userSseConnections.add(connection)
  const targeted = { kind: 'ws' as const, message: wsMessage, scopes: connection.scopes }
  await delivery.deliverNotification(targeted)
  assert.equal(written.length, 1)
  live = false
  clock.advancePastTtl()
  await delivery.deliverNotification(targeted)
  assert.equal(written.length, 1)
  const hydration = createConnectionHydration({
    threadSseConnections: delivery.threadSseConnections, userSseConnections: delivery.userSseConnections,
    canDeliverUser: delivery.canDeliverUser,
    canAdmitUser: delivery.canAdmitUser,
    transport: { listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({
      truncated: false, events: [{ id: 1n, channelId: null, recipientUserId: USER_ID,
        eventType: wsMessage.event, payload: wsMessage, createdAt: new Date() }],
    }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.equal(written.length, 1, 'backlog recovery cannot bypass the upstream gate')
  assert.equal(connection.lastEventId, 0n, 'an authority outage cannot consume undelivered replay rows')
  assert.ok(ended > 0, 'the transport must reconnect and re-admit rather than silently stay stale')
  live = true
  clock.advancePastTtl()
  await hydration.resyncRegisteredConnections()
  assert.equal(connection.lastEventId, 1n)
  assert.equal(written.length, 2, 'the missed durable row is replayed after fresh authority recovers')
  await delivery.deliverNotification(targeted)
  assert.equal(written.length, 3, 'an upstream recovery resumes the existing stream')
})

test('a suppressed final thread event remains replayable after authority recovers without another live event', async () => {
  const clock = createClock()
  let live = false
  let ended = 0
  const written: string[] = []
  const delivery = createWsNotificationDelivery({ now: clock.now, canAccessChannelEvent: async () => true,
    entitlements: { canAccessOrganizationEvent: async () => live, resolveThreadChannelId: async () => CHANNEL_ID } })
  const connection = createThreadConnection(written)
  connection.response.end = () => { ended += 1 }
  delivery.threadSseConnections.add(connection)
  const event = { threadId: THREAD_ID, sequence: 1, event: 'stream.done', data: { content: 'Final message' },
    ts: new Date().toISOString() } as ThreadStreamEvent
  const hydration = createConnectionHydration({
    threadSseConnections: delivery.threadSseConnections, userSseConnections: delivery.userSseConnections,
    canDeliverThread: delivery.canDeliverThread,
    transport: { listThreadEvents: async () => [event],
      listRealtimeEventsAfter: async () => ({ truncated: false, events: [] }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.equal(written.length, 0)
  assert.equal(connection.lastSequence, 0)
  assert.equal(ended, 1, 'EOF starts existing reconnect/re-admission and bootstrap paths')
  live = true
  clock.advancePastTtl()
  await hydration.resyncRegisteredConnections()
  assert.equal(written.length, 1)
  assert.ok(written[0]?.includes('Final message'))
  assert.equal(connection.lastSequence, 1)
})

test('matched transient scope failures retain replay while unrelated scopes progress', async () => {
  const clock = createClock()
  let unavailable = true
  let ended = 0
  const written: string[] = []
  const delivery = createWsNotificationDelivery({ now: clock.now,
    entitlements: { canAccessOrganizationEvent: async () => true },
    canAccessChannelEvent: async () => {
      if (unavailable) throw new Error('Transient lookup failure')
      return true
    },
  })
  const connection = createUserConnection(written)
  connection.response.writableEnded = false
  connection.response.end = () => { ended += 1; connection.response.writableEnded = true }
  delivery.userSseConnections.add(connection)
  const hydration = createConnectionHydration({
    threadSseConnections: delivery.threadSseConnections, userSseConnections: delivery.userSseConnections,
    canDeliverUser: delivery.canDeliverUser,
    canAdmitUser: delivery.canAdmitUser,
    transport: { listThreadEvents: async () => [], listRealtimeEventsAfter: async () => ({ truncated: false,
      events: [1n, 2n].map((id) => ({ id,
        channelId: id === 1n ? '40000000-0000-4000-8000-000000000009' : CHANNEL_ID,
        recipientUserId: null, eventType: wsMessage.event, payload: wsMessage, createdAt: new Date() })),
    }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.equal(connection.lastEventId, 1n, 'irrelevant subscription rows do not block useful replay')
  assert.equal(written.length, 0)
  assert.equal(ended, 1, 'a matched-but-unavailable scope ends the real response boundary once')
  unavailable = false
  clock.advancePastTtl()
  // The reconnect obtains a fresh ServerResponse after HTTP re-admission.
  connection.response = { ...connection.response, writableEnded: false }
  await hydration.resyncRegisteredConnections()
  assert.equal(connection.lastEventId, 2n)
  assert.equal(written.length, 1, 'the withheld row replays without another live event')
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
