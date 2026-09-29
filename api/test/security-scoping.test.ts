import assert from 'node:assert/strict'
import test from 'node:test'

import type { WsScope } from '@nessie/schemas'
import { buildAccessibleChannelWhere } from '@nessie/team-admin'
import { shouldDeliverWsNotification } from '../src/realtime/hub.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000010'
const channelId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'

test('channel visibility filter allows public standard rooms, explicit memberships and a Clients room\'s people', () => {
  assert.deepEqual(
    buildAccessibleChannelWhere({ organizationId, userId }),
    {
      organizationId,
      // Soft-deleted channels are hidden from every reader built on this.
      deletedAt: null,
      OR: [
        { type: 'standard', systemChannelType: null, visibility: 'public' },
        { members: { some: { userId } } },
        // A Clients channel's activity room: its grants and monitor, and an
        // organisation owner or admin — no membership rows.
        {
          systemChannelType: 'client_channel',
          OR: [
            { commsEndpointRoom: { is: { OR: [{ grants: { some: { userId } } }, { monitorUserId: userId }] } } },
            { organization: { members: { some: { userId, deactivatedAt: null, role: { in: ['owner', 'admin'] } } } } },
          ],
        },
      ],
    },
  )
})

test('owner channel visibility filter stays scoped to the organization', () => {
  assert.deepEqual(
    buildAccessibleChannelWhere({
      includeAllOrgChannels: true,
      organizationId,
      userId,
    }),
    { organizationId, deletedAt: null },
  )
})

test('channel-scoped websocket events require both subscription interest and channel access', async () => {
  const connectionScopes: WsScope[] = [
    { kind: 'organization', organizationId },
  ]
  const notificationScopes: WsScope[] = [
    { kind: 'organization', organizationId },
    { kind: 'channel', channelId },
  ]

  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes,
      notificationScopes,
      canAccessChannel: async () => false,
    }),
    false,
  )

  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes,
      notificationScopes,
      canAccessChannel: async () => true,
    }),
    true,
  )
})

test('channel-scoped websocket events do not deliver to unrelated subscriptions', async () => {
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [
        { kind: 'agent', agentId: '00000000-0000-4000-8000-000000000004' },
      ],
      notificationScopes: [
        { kind: 'channel', channelId },
      ],
      canAccessChannel: async () => true,
    }),
    false,
  )
})

test('dashboard websocket events need matching subscription interest and live access', async () => {
  const dashboardId = '00000000-0000-4000-8000-000000000006'
  const scopes: WsScope[] = [{ kind: 'dashboard', dashboardId }]

  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: scopes,
      notificationScopes: scopes,
      canAccessChannel: async () => true,
      canAccessDashboard: async () => false,
    }),
    false,
  )
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: scopes,
      notificationScopes: scopes,
      canAccessChannel: async () => true,
      canAccessDashboard: async () => true,
    }),
    true,
  )
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [{ kind: 'organization', organizationId }],
      notificationScopes: scopes,
      canAccessChannel: async () => true,
      canAccessDashboard: async () => true,
    }),
    false,
  )
})

test('multi-channel websocket events require access to every channel scope', async () => {
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [
        { kind: 'organization', organizationId },
      ],
      notificationScopes: [
        { kind: 'organization', organizationId },
        { kind: 'channel', channelId },
        { kind: 'channel', channelId: '00000000-0000-4000-8000-000000000005' },
      ],
      canAccessChannel: async (candidateChannelId) => candidateChannelId === channelId,
    }),
    false,
  )
})

test('recipient-private events stay within the recipient organization', async () => {
  const notificationScopes: WsScope[] = [
    { kind: 'organization', organizationId },
    { kind: 'user', organizationId, userId },
  ]

  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [{ kind: 'user', organizationId, userId }],
      notificationScopes,
      canAccessChannel: async () => true,
    }),
    true,
  )
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [{ kind: 'user', organizationId: otherOrganizationId, userId }],
      notificationScopes,
      canAccessChannel: async () => true,
    }),
    false,
  )
})
