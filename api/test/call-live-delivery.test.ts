import assert from 'node:assert/strict'
import test from 'node:test'

import type { WsEventMessage } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery } from '../src/realtime/notification-fanout.js'
import type { UserSseConnection } from '../src/realtime/notification-delivery.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

const ORGANIZATION_ID = '40000000-0000-4000-8000-000000000001'
const USER_ID = '40000000-0000-4000-8000-000000000003'
const CHANNEL_ID = '40000000-0000-4000-8000-000000000004'

const createClock = () => {
  let value = 1_000
  return {
    now: () => value,
    advancePastTtl: () => {
      value += REALTIME_ENTITLEMENT_TTL_MS + 1
    },
  }
}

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
  scopes: [{ kind: 'user', organizationId: ORGANIZATION_ID, userId: USER_ID }],
  userId: USER_ID,
})

test('incoming call live fan-out requires the selected channel and current authority', async () => {
  const clock = createClock()
  const teamA = '40000000-0000-4000-8000-000000000007'
  const teamB = '40000000-0000-4000-8000-000000000008'
  let teamAAccess = true
  let channelAuthorityAvailable = true
  const channelChecks: string[] = []
  const teamChecks: string[] = []
  const { deliverNotification, userSseConnections, wsConnections } = createWsNotificationDelivery({
    entitlements: {
      canAccessAgentEvent: async () => false,
      canAccessOrganizationEvent: async () => true,
      canAccessTeamEvent: async (request) => {
        teamChecks.push(`${request.teamId}:${request.selectedTeamId}`)
        return request.teamId === teamA && request.selectedTeamId === teamA && teamAAccess
      },
      resolveThreadChannelId: async () => null,
    },
    canAccessChannelEvent: async (request) => {
      channelChecks.push(`${request.teamId}:${request.channelId}`)
      if (!channelAuthorityAvailable) throw new Error('UOA unavailable')
      return request.teamId === teamA && teamAAccess
    },
    now: clock.now,
  })
  const userScopes: WsScope[] = [{ kind: 'user', organizationId: ORGANIZATION_ID, userId: USER_ID }]
  const liveTeamA: string[] = []
  const liveTeamB: string[] = []
  userSseConnections.add({ ...createUserConnection(liveTeamA), scopes: userScopes, teamId: teamA })
  userSseConnections.add({ ...createUserConnection(liveTeamB), scopes: userScopes, teamId: teamB })
  const wsTeamA: WsEventMessage[] = []
  const wsTeamB: WsEventMessage[] = []
  wsConnections.add({
    close: () => undefined,
    organizationId: ORGANIZATION_ID,
    scopes: userScopes,
    send: (message) => wsTeamA.push(message),
    teamId: teamA,
    userId: USER_ID,
  })
  wsConnections.add({
    close: () => undefined,
    organizationId: ORGANIZATION_ID,
    scopes: userScopes,
    send: (message) => wsTeamB.push(message),
    teamId: teamB,
    userId: USER_ID,
  })

  const message: WsEventMessage = {
    data: {
      callId: '40000000-0000-4000-8000-000000000009',
      channelId: CHANNEL_ID,
      channelName: 'Team A room',
      caller: { avatarUrl: null, displayName: null, id: USER_ID },
      expiresAt: new Date(1_000).toISOString(),
      meetingUri: 'https://meet.example.test/call',
      revision: 1,
    },
    event: 'call.incoming',
    ts: new Date(0).toISOString(),
    type: 'event',
  }
  const scopes: WsScope[] = userScopes
  await deliverNotification({ kind: 'ws', message, scopes })

  assert.equal(liveTeamA.length, 1, 'the selected team receives the live ring')
  assert.equal(liveTeamB.length, 0, 'same-org membership in another team is insufficient')
  assert.equal(wsTeamA.length, 1)
  assert.equal(wsTeamB.length, 0)

  teamAAccess = false
  clock.advancePastTtl()
  await deliverNotification({ eventId: '1', kind: 'ws', message, scopes })

  assert.equal(liveTeamA.length, 1, 'revocation blocks later live fan-out')
  assert.equal(wsTeamA.length, 1)
  teamAAccess = true
  channelAuthorityAvailable = false
  clock.advancePastTtl()
  await deliverNotification({ eventId: '2', kind: 'ws', message, scopes })

  assert.equal(liveTeamA.length, 1, 'an authority outage fails closed for live fan-out')
  assert.equal(wsTeamA.length, 1)
  assert.equal(channelChecks.length, 4, 'only selected Team A reaches its channel check')
  assert.ok(teamChecks.some((entry) => entry.startsWith(`${teamB}:`)),
    'Team B reaches the exact selected-team gate and is refused')
})
