import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createAccountsHarness } from './accounts-harness.js'
import { registerEmailTriggerSetupRoutes } from '../src/routes/trigger-email-setup.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('email source routes pass the actual requester and recheck live admission before their strict DTO', async t => {
  const prisma = new PrismaClient()
  const h = await createAccountsHarness(prisma, registerEmailTriggerSetupRoutes)
  t.after(async () => { await h.close(); await prisma.$disconnect() })
  h.as('admin')
  await prisma.agentBinding.create({ data: { agentId: h.ids.agentShared, channelId: h.ids.channel } })
  await prisma.teamMember.create({ data: { teamId: h.ids.team, userId: h.ids.users.admin } })
  await prisma.mailboxConnection.update({ where: { id: h.ids.mailboxShared }, data: { status: 'active' } })
  const endpoint = await prisma.commsEndpoint.create({ data: { organizationId: h.ids.organizationId,
    teamId: h.ids.team, provider: 'email', externalAccountId: h.ids.mailboxShared, mailboxConnectionId: h.ids.mailboxShared,
    label: 'Support email', address: 'support@example.test', status: 'read_only' } })
  await prisma.commsEndpointGrant.create({ data: { endpointId: endpoint.id, userId: h.ids.users.admin,
    role: 'manager', grantedByUserId: h.ids.users.admin } })
  await prisma.commsEndpointAgentAccess.create({ data: { endpointId: endpoint.id, agentId: h.ids.agentShared,
    organizationId: h.ids.organizationId, grantedByUserId: h.ids.users.admin, mode: 'draft' } })
  const url = '/api/agents/' + h.ids.agentShared + '/trigger-sources'
  const allowed = await h.app.inject({ method: 'GET', url })
  assert.equal(allowed.statusCode, 200, allowed.body)
  const rows = allowed.json().data
  assert.equal(rows.length, 1)
  assert.equal(rows[0].endpointId, endpoint.id)
  assert.equal(rows[0].receivesInbox, false, 'read-only source is never presented as receiving customer wakes')
  assert.equal(Object.hasOwn(rows[0], 'triggerId'), false)
  const choices = await h.app.inject({ method: 'GET', url: '/api/agents/' + h.ids.agentShared + '/email-trigger-options' })
  assert.equal(choices.statusCode, 200, choices.body)
  assert.ok(choices.json().data.accounts.every((row: { incomingMailActions: unknown }) => row.incomingMailActions))
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: h.ids.organizationId, userId: h.ids.users.admin } }, data: { role: 'member' } })
  const revoked = await h.app.inject({ method: 'GET', url })
  assert.equal(revoked.statusCode, 404, 'stale admin session claim cannot read the manager-only source projection')
  assert.equal(revoked.json().error.code, 'EMAIL_TRIGGER_UNAVAILABLE')
})
