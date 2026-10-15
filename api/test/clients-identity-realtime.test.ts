import assert from 'node:assert/strict'
import test from 'node:test'

import type { WsEventMessage, RealtimeNotificationPayload } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery, shouldDeliverWsNotification } from
  '../src/realtime/notification-delivery.js'
import { REALTIME_ENTITLEMENT_TTL_MS } from '../src/realtime/delivery-entitlements.js'

const organizationId = '40000000-0000-4000-8000-000000000001'
const teamId = '40000000-0000-4000-8000-000000000002'
const otherTeamId = '40000000-0000-4000-8000-000000000003'
const userId = '40000000-0000-4000-8000-000000000004'
const scope: WsScope = { kind: 'team', organizationId, teamId }
const message: WsEventMessage = { type: 'event', event: 'comms.contacts.updated',
  data: {}, ts: new Date().toISOString() }
const notification: RealtimeNotificationPayload = { kind: 'ws', message, scopes: [scope] }

test('contact hints require the selected team and a live entitlement', async () => {
  assert.equal(await shouldDeliverWsNotification({ connectionScopes: [scope],
    notificationScopes: [scope], canAccessAgent: async () => true,
    canAccessChannel: async () => true, canAccessOrganization: async () => true }), false,
  'an org membership fallback must not deliver a team contact hint')
  let allowed = true
  let now = 0
  const checks: string[] = []
  const { deliverNotification, wsConnections } = createWsNotificationDelivery({
    entitlements: { canAccessTeamEvent: async (input) => {
      checks.push(input.teamId)
      return allowed && input.teamId === teamId && input.selectedTeamId === teamId
    } }, now: () => now,
  })
  const selected: WsEventMessage[] = []
  const other: WsEventMessage[] = []
  wsConnections.add({ close: () => undefined, organizationId, teamId, userId,
    scopes: [scope], send: (event) => selected.push(event) })
  wsConnections.add({ close: () => undefined, organizationId, teamId: otherTeamId, userId,
    scopes: [{ kind: 'team', organizationId, teamId: otherTeamId }],
    send: (event) => other.push(event) })
  await deliverNotification(notification)
  assert.equal(selected.length, 1)
  assert.equal(other.length, 0)
  allowed = false
  now += REALTIME_ENTITLEMENT_TTL_MS + 1
  await deliverNotification(notification)
  assert.equal(selected.length, 1, 'revocation stops updates on the open socket')
  assert.deepEqual(checks, [teamId, teamId])
})
