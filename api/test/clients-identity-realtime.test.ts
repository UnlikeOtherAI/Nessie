import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { WsEventMessage, RealtimeNotificationPayload } from '@nessie/runtime'
import type { WsScope } from '@nessie/schemas'

import { createWsNotificationDelivery, shouldDeliverWsNotification } from
  '../src/realtime/notification-delivery.js'
import { createRealtimeDeliveryEntitlements, REALTIME_ENTITLEMENT_TTL_MS } from
  '../src/realtime/delivery-entitlements.js'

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

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('local team revocation stops contact updates on an open socket', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Realtime team ${suffix}` } })
  const user = await prisma.user.create({ data: {
    displayName: 'Realtime contact viewer', email: `realtime-${suffix}@example.test`,
  } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Contact team',
  } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Contact team' } })
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'member',
  } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  const mayReceive = createRealtimeDeliveryEntitlements(prisma).canAccessTeamEvent!
  const request = { organizationId: organization.id, teamId: team.id,
    selectedTeamId: team.id, userId: user.id }
  assert.equal(await mayReceive(request), true)
  const membership = { organizationId_userId: { organizationId: organization.id, userId: user.id } }
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: new Date() } })
  assert.equal(await mayReceive(request), false, 'a retained team membership cannot admit a deactivated member')
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: null } })
  await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
  assert.equal(await mayReceive(request), false)
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: organization.id, userId: user.id,
  } }, data: { role: 'admin' } })
  assert.equal(await mayReceive(request), true, 'an organisation admin may select this team')
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: new Date() } })
  assert.equal(await mayReceive(request), false, 'a retained admin role cannot admit a deactivated member')
  await prisma.organizationMember.update({ where: membership, data: { deactivatedAt: null } })
  assert.equal(await mayReceive({ ...request, selectedTeamId: randomUUID() }), false)
})
