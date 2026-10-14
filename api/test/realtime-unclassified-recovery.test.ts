import assert from 'node:assert/strict'
import test from 'node:test'
import type { RealtimeReplayEvent, WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { createWsNotificationDelivery, type UserSseConnection } from '../src/realtime/notification-delivery.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'
import { formatRealtimeGapEvent } from '../src/realtime/sse-frames.js'

test('gap control frames keep the canonical event, accurate reason and no replay id', () => {
  for (const reason of ['replay_truncated', 'replay_scope_missing'] as const) {
    const lines = formatRealtimeGapEvent(reason).split('\n')
    assert.ok(lines.includes('event: realtime.gap'))
    assert.equal(lines.some((line) => line.startsWith('id:')), false)
    assert.deepEqual(JSON.parse(lines.find((line) => line.startsWith('data:'))!.slice(6)), { reason })
  }
})

const org = '10000000-0000-4000-8000-000000000001'
const user = '10000000-0000-4000-8000-000000000002'
const team = '10000000-0000-4000-8000-000000000003'
const identity = { organizationId: 'org-uoa', teamId: 'team-uoa', subject: 'person', tokenVersion: 4 }
const privatePayload: WsEventMessage = { type: 'event', event: 'agent.updated',
  ts: new Date().toISOString(), data: { note: 'Unclassified private team payload' } }
const row = (id: bigint): RealtimeReplayEvent => ({ id, channelId: null, recipientUserId: null,
  createdAt: new Date(), eventType: privatePayload.event, payload: privatePayload })
const scopes = [{ kind: 'user', organizationId: org, userId: user },
  { kind: 'team', organizationId: org, teamId: team }] as WsScope[]

const fixture = () => {
  let now = 1_000
  let standing: 'allowed' | 'forbidden' | 'unavailable' = 'unavailable'
  let ended = 0
  const frames: string[] = []
  const delivery = createWsNotificationDelivery({ now: () => now,
    entitlements: { canAccessOrganizationEvent: async (viewer) => {
      return standing === 'allowed' && viewer.teamId === team
        && JSON.stringify(viewer.uoaIdentity) === JSON.stringify(identity)
    } },
  })
  const connection = { kind: 'user', organizationId: org, userId: user, teamId: team, uoaIdentity: identity,
    scopes, channelIds: new Set<string>(), pending: [], lastEventId: 0n, hydrating: false,
    response: { write: (frame: string) => { frames.push(frame); return true }, once: () => undefined,
      end: () => { ended += 1 } },
  } as UserSseConnection
  delivery.userSseConnections.add(connection)
  return { connection, delivery, frames, ended: () => ended, setStanding: (next: typeof standing) => {
    standing = next
    now += REALTIME_ENTITLEMENT_TTL_MS + 1
  } }
}

test('ambiguous backlog recovers through one authorized bootstrap without payload or a later live event', async () => {
  const state = fixture()
  const historical = [row(1n), row(2n)]
  const hydration = createConnectionHydration({
    threadSseConnections: state.delivery.threadSseConnections, userSseConnections: state.delivery.userSseConnections,
    canAdmitUser: state.delivery.canAdmitUser, canDeliverUser: state.delivery.canDeliverUser,
    transport: { listThreadEvents: async () => [],
      listRealtimeEventsAfter: async () => ({ events: historical, truncated: false }) },
  })
  await hydration.resyncRegisteredConnections()
  assert.equal(state.frames.length, 0)
  assert.equal(state.connection.lastEventId, 0n)
  assert.ok(state.ended() > 0)
  state.setStanding('allowed')
  await hydration.resyncRegisteredConnections()
  assert.equal(state.frames.length, 1, 'one hydration must not trigger a query invalidation per legacy row')
  assert.ok(state.frames[0]?.includes('event: realtime.gap'))
  assert.ok(state.frames[0]?.includes('replay_scope_missing'))
  assert.equal(state.frames[0]?.includes('id:'), false)
  assert.equal(state.frames[0]?.includes('Unclassified private team payload'), false)
  assert.equal(state.connection.lastEventId, 2n)
  assert.equal(historical.length, 2, 'recovery preserves the historical rows')
  for (const standing of ['forbidden', 'allowed'] as const) {
    state.setStanding(standing)
    state.connection.lastEventId = 0n
    if (standing === 'allowed') state.connection.uoaIdentity = undefined
    await hydration.resyncRegisteredConnections()
    assert.equal(state.frames.length, 1, 'revocation and missing original proof disclose no bootstrap or payload')
    assert.equal(state.connection.lastEventId, 0n)
  }
})

test('live events buffered during hydration use the same coalesced bootstrap without unclassified payload', async () => {
  const state = fixture()
  state.setStanding('allowed')
  const hydration = createConnectionHydration({
    threadSseConnections: state.delivery.threadSseConnections, userSseConnections: state.delivery.userSseConnections,
    canAdmitUser: state.delivery.canAdmitUser, canDeliverUser: state.delivery.canDeliverUser,
    transport: { listThreadEvents: async () => [], listRealtimeEventsAfter: async () => {
      await state.delivery.deliverNotification({ kind: 'ws', eventId: '3', message: privatePayload,
        scopes: [scopes[1]!] })
      return { events: [row(1n), row(2n)], truncated: false }
    } },
  })
  await hydration.resyncRegisteredConnections()
  assert.equal(state.frames.length, 1, 'backlog and pending batch share one bootstrap signal')
  assert.equal(state.frames[0]?.includes('Unclassified private team payload'), false)
  assert.equal(state.frames[0]?.includes('id:'), false)
  assert.equal(state.connection.lastEventId, 3n)
  assert.equal(state.connection.pending.length, 0)
  assert.equal(state.connection.hydrating, false)
})
