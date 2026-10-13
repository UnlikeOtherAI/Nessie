import assert from 'node:assert/strict'
import test from 'node:test'

import type { WsScope } from '@nessie/schemas'
import { channelInTeamWhere, mailboxReadableWhere } from '@nessie/db'
import { buildAccessibleChannelWhere } from '@nessie/team-admin'
import { shouldDeliverWsNotification } from '../src/realtime/hub.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const otherOrganizationId = '00000000-0000-4000-8000-000000000010'
const channelId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'
const teamId = '00000000-0000-4000-8000-000000000004'

test('channel visibility filter allows public standard rooms and explicit memberships', () => {
  assert.deepEqual(
    buildAccessibleChannelWhere({ organizationId, teamId, userId }),
    {
      organizationId,
      // Soft-deleted channels are hidden from every reader built on this.
      deletedAt: null,
      // Integrated conversations are reached through their owning dashboard.
      dashboardId: null,
      // The selected team bounds both arms below.
      ...channelInTeamWhere(teamId),
      AND: [{ OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'agent_email' } },
        { agentMailbox: { is: mailboxReadableWhere({ organizationId, teamId, userId }) } },
      ] }],
      OR: [
        { type: 'standard', systemChannelType: null, visibility: 'public' },
        { members: { some: { userId } } },
        { systemChannelType: 'agent_email', agentMailbox: {
          is: mailboxReadableWhere({ organizationId, teamId, userId }),
        } },
      ],
    },
  )
})

test('owner channel visibility filter stays scoped to the selected team', () => {
  assert.deepEqual(
    buildAccessibleChannelWhere({
      includeAllOrgChannels: true,
      organizationId,
      teamId,
      userId,
    }),
    { organizationId, deletedAt: null, dashboardId: null, ...channelInTeamWhere(teamId),
      AND: [{ OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'agent_email' } },
        { agentMailbox: { is: mailboxReadableWhere({ organizationId, teamId, userId, isOrganizationAdmin: true }) } },
      ] }],
    },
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

test('team-scoped events stop at a revoked organisation membership like organisation ones', async () => {
  const teamScope: WsScope = { kind: 'team', organizationId, teamId } as WsScope
  const deliver = (member: boolean) => shouldDeliverWsNotification({
    connectionScopes: [teamScope],
    notificationScopes: [teamScope],
    canAccessAgent: async () => true,
    canAccessChannel: async () => true,
    canAccessOrganization: async (candidate) => member && candidate === organizationId,
  })
  assert.equal(await deliver(true), true)
  assert.equal(await deliver(false), false, 'a deactivated member\'s open socket gets no team events')
})
