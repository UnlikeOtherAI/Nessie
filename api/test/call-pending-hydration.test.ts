import assert from 'node:assert/strict'
import test from 'node:test'

import type { PgRealtimeTransport, WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import { createWsNotificationDelivery } from '../src/realtime/notification-fanout.js'
import type { UserSseConnection } from '../src/realtime/notification-delivery.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

const organizationId = '40000000-0000-4000-8000-000000000001'
const userId = '40000000-0000-4000-8000-000000000003'
const teamId = '40000000-0000-4000-8000-000000000007'
const channelId = '40000000-0000-4000-8000-000000000004'
const userScopes: WsScope[] = [{ kind: 'user', organizationId, userId }]

test('pending call replay is rechecked after authorization changes during hydration', async () => {
  let now = 1_000
  let channelAccess = true
  const message: WsEventMessage = {
    data: {
      callId: '40000000-0000-4000-8000-000000000010',
      channelId,
      channelName: 'Team A room',
      caller: { avatarUrl: null, displayName: null, id: userId },
      expiresAt: new Date(10_000).toISOString(),
      meetingUri: 'https://meet.example.test/pending-call',
      revision: 1,
    },
    event: 'call.incoming',
    ts: new Date(1_000).toISOString(),
    type: 'event',
  }
  const delivery = createWsNotificationDelivery({
    canAccessChannelEvent: async (request) => request.channelId === channelId && channelAccess,
    entitlements: {
      canAccessAgentEvent: async () => false,
      canAccessOrganizationEvent: async () => false,
      canAccessTeamEvent: async (request) => request.teamId === request.selectedTeamId && channelAccess,
      resolveThreadChannelId: async () => null,
    },
    now: () => now,
  })
  const written: string[] = []
  const connection: UserSseConnection = {
    kind: 'user',
    channelIds: new Set(),
    hydrating: true,
    lastEventId: 0n,
    organizationId,
    pending: [],
    response: {
      once: () => undefined,
      write: (chunk) => { written.push(chunk); return true },
    },
    scopes: userScopes,
    teamId,
    userId,
  }
  delivery.userSseConnections.add(connection)
  const transport: Pick<PgRealtimeTransport, 'listRealtimeEventsAfter' | 'listThreadEvents'> = {
    listRealtimeEventsAfter: async () => {
      await delivery.deliverNotification({ eventId: '1', kind: 'ws', message, scopes: userScopes })
      assert.equal(connection.pending.length, 1, 'the live event waits behind the backlog read')
      channelAccess = false
      now += REALTIME_ENTITLEMENT_TTL_MS + 1
      return { events: [], truncated: false }
    },
    listThreadEvents: async () => [],
  }
  const hydration = createConnectionHydration({
    canDeliverUserMessage: delivery.canDeliverUserMessage,
    threadSseConnections: new Set(),
    transport,
    userSseConnections: delivery.userSseConnections,
  })

  await hydration.hydrateUserConnection(connection)

  assert.equal(written.length, 0, 'the revoked pending ring is not written after hydration')
  assert.equal(connection.pending.length, 0)
  assert.equal(connection.lastEventId, 1n, 'the denied persisted row advances the replay cursor')
})
