import assert from 'node:assert/strict'
import test from 'node:test'

import type { WsScope } from '@nessie/schemas'
import { channelInTeamWhere, mailboxReadableWhere } from '@nessie/db'
import { buildAccessibleChannelWhere } from '@nessie/team-admin'
import { shouldDeliverWsNotification } from '../src/realtime/hub.js'
import { makeScopeChannel, matchesVisibilityWhere, teamWithoutGuests } from './visibility-scope.fixture.js'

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
      AND: [channelInTeamWhere(teamId, userId), { OR: [
        { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
      ] }, { OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'agent_email' } },
        { agentMailbox: { is: mailboxReadableWhere({ organizationId, teamId, userId }) } },
      ] }],
      OR: [
        { type: 'standard', systemChannelType: null, visibility: 'public' },
        { members: { some: { userId } } },
        // The AND clause above enforces mailbox access for this branch and for stale channel members.
        { systemChannelType: 'agent_email' },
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
    { organizationId, deletedAt: null, dashboardId: null,
      AND: [channelInTeamWhere(teamId, userId), { OR: [
        { systemChannelType: null }, { systemChannelType: { not: 'client_channel' } },
      ] }, { OR: [
        { systemChannelType: null },
        { systemChannelType: { not: 'agent_email' } },
        { agentMailbox: { is: mailboxReadableWhere({ organizationId, teamId, userId, isOrganizationAdmin: true }) } },
      ] }],
    },
  )
})

test('ordinary channel directory keeps audience, team, project ownership and Clients boundaries together', () => {
  const publicRoom = makeScopeChannel({ organizationId, teamId }, { visibility: 'public' })
  const memberRoom = { ...publicRoom, visibility: 'private', members: [{ userId }] }
  const clients = { ...memberRoom, projectId: null, project: null, systemChannelType: 'client_channel' }
  const legacy = makeScopeChannel({ organizationId, teamId })
  legacy.project!.teamId = null
  legacy.project!.team = null
  legacy.project!.teams = [{ id: teamId, ...teamWithoutGuests }]
  legacy.members = [{ userId }]
  const guestTeam = { guestSetups: [{ userId }] }
  const guestRoom = { ...publicRoom, team: guestTeam, project: { ...publicRoom.project!, team: guestTeam } }
  for (const owner of [false, true]) {
    const where = buildAccessibleChannelWhere({ organizationId, teamId, userId, includeAllOrgChannels: owner })
    const cases = [
      ['a guest outside their projects', guestRoom, false],
      ['a guest in their project', { ...guestRoom, project: { ...guestRoom.project, members: [{ userId }] } }, true],
      ['public standard', publicRoom, true], ['private member', memberRoom, true],
      ['private nonmember', { ...memberRoom, members: [] }, owner],
      ['public DM nonmember', { ...publicRoom, type: 'dm' }, owner],
      ['sibling project despite ambient team',
        { ...publicRoom, project: { ...publicRoom.project!, teamId: 'sibling' } }, false],
      ['foreign organization', { ...publicRoom, organizationId: otherOrganizationId }, false],
      ['member Clients room', clients, false], ['public Clients room', { ...clients, visibility: 'public' }, false],
      ['project-free ordinary room', { ...publicRoom, project: null, projectId: null }, false],
      ['soft-deleted', { ...publicRoom, deletedAt: new Date() }, false],
      ['integrated chat', { ...publicRoom, dashboardId: 'dashboard' }, false],
      ['legacy anchor', legacy, true],
    ] as const
    for (const [name, row, expected] of cases) {
      assert.equal(matchesVisibilityWhere(row, where), expected, `${owner}: ${name}`)
    }
  }
})

test('hosted email directory visibility keeps its mailbox floor despite stale channel membership or owner role', () => {
  const room = makeScopeChannel({ organizationId, teamId }, { systemChannelType: 'agent_email', members: [{ userId }] })
  const mailbox = { organizationId, teamId, retiredAt: null, deletedAt: null, principalUserId: userId,
    channel: { project: room.project },
    agent: { organizationId, deletedAt: null, parentAgentId: null, agentKind: 'personal_assistant',
      executionMode: 'internal', systemManaged: true } }
  for (const owner of [false, true]) {
    const where = buildAccessibleChannelWhere({ organizationId, teamId, userId, includeAllOrgChannels: owner })
    assert.equal(matchesVisibilityWhere({ ...room, agentMailbox: mailbox }, where), true)
    const anotherPerson = { ...room, agentMailbox: { ...mailbox, principalUserId: 'someone-else' } }
    assert.equal(matchesVisibilityWhere(anotherPerson, where), false)
    const guestRoom = { project: { ...room.project!, team: { guestSetups: [{ userId }] } } }
    const asGuest = { ...room, agentMailbox: { ...mailbox, channel: guestRoom } }
    assert.equal(matchesVisibilityWhere(asGuest, where), false, 'a guest has no mailbox')
    assert.equal(matchesVisibilityWhere({ ...room, agentMailbox: null }, where), false)
  }
})

test('visibility fake preserves NULL exclusion and refuses unmodelled scalar query operators', () => {
  const excludeClients = { systemChannelType: { not: 'client_channel' } }
  assert.equal(matchesVisibilityWhere({ systemChannelType: null }, excludeClients), false)
  assert.equal(matchesVisibilityWhere({ project: null }, { project: { is: { teamId } } }), false)
  assert.throws(() => matchesVisibilityWhere({ id: channelId }, { id: { contains: 'room' } }), /Unmodelled/)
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
      canAccessOrganization: async () => true,
    }),
    true,
  )
  assert.equal(
    await shouldDeliverWsNotification({
      connectionScopes: [{ kind: 'user', organizationId: otherOrganizationId, userId }],
      notificationScopes,
      canAccessChannel: async () => true,
      canAccessOrganization: async () => true,
    }),
    false,
  )
})

test('team-scoped events stop when live team access is revoked', async () => {
  const teamScope: WsScope = { kind: 'team', organizationId, teamId } as WsScope
  const deliver = (member: boolean) => shouldDeliverWsNotification({
    connectionScopes: [teamScope],
    notificationScopes: [teamScope],
    canAccessAgent: async () => true,
    canAccessChannel: async () => true,
    canAccessOrganization: async (candidate) => member && candidate === organizationId,
    canAccessTeam: async (candidateOrg, candidateTeam) =>
      member && candidateOrg === organizationId && candidateTeam === teamId,
  })
  assert.equal(await deliver(true), true)
  assert.equal(await deliver(false), false, 'a deactivated member\'s open socket gets no team events')
})
