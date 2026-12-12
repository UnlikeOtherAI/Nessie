import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import Fastify from 'fastify'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'
import { registerConnectedMailRoutes } from '../src/routes/connected-mail.js'
import type { RouteDeps } from '../src/routes/types.js'
import { contactsApp, seedContacts, actorFor } from './comms-contacts-fixture.js'
import { shouldDeliverWsNotification } from '../src/realtime/notification-delivery.js'
import { WsScopeSchema } from '@nessie/schemas'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Clients metadata hints commit atomically, contain only ids, and follow the row team', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const listener = new Client({ connectionString: process.env.DATABASE_URL })
  await listener.connect()
  await listener.query('LISTEN nessie_realtime')
  const messages: Array<{ scopes: unknown[]; message: { data: { kind: string; id: string } } }> = []
  listener.on('notification', (event) => { if (event.payload) messages.push(JSON.parse(event.payload)) })
  t.after(async () => { await listener.end(); await seed.cleanup(); await prisma.$disconnect() })
  const list = await prisma.commsContactList.create({ data: {
    name: 'Private test name', organizationId: seed.organizationId, teamId: seed.teamA,
  } })
  const waitFor = async (count: number) => {
    const start = Date.now()
    while (messages.filter((event) => event.message.data.id === list.id).length < count && Date.now() - start < 2000) {
      await new Promise((done) => setTimeout(done, 10))
    }
    return messages.filter((event) => event.message.data.id === list.id)
  }
  const initial = await waitFor(1)
  assert.deepEqual(initial[0]?.message.data, { kind: 'contact-list', id: list.id })
  assert.deepEqual(initial[0]?.scopes, [{ kind: 'team', organizationId: seed.organizationId, teamId: seed.teamA }])
  assert.ok(!JSON.stringify(initial).includes('Private test name'))
  await assert.rejects(prisma.$transaction(async (tx) => {
    await tx.commsContactList.update({ where: { id: list.id }, data: { name: 'Rolled back' } })
    throw new Error('rollback')
  }), /rollback/)
  await prisma.commsContactList.update({ where: { id: list.id }, data: { name: 'Renamed' } })
  const renamed = await waitFor(2)
  assert.equal(renamed.length, 2, 'rollback must not notify')
  await prisma.commsContactList.update({ where: { id: list.id }, data: { teamId: seed.teamB } })
  const moved = await waitFor(4)
  assert.equal(moved.length, 4, 'the old and new team each retire or read their own row')
  await prisma.$transaction(async (tx) => {
    await tx.commsContactList.update({ where: { id: list.id }, data: { name: 'Intermediate' } })
    await tx.commsContactList.update({ where: { id: list.id }, data: { name: 'Renamed' } })
  })
  const coalesced = await waitFor(5)
  await listener.query('SELECT 1')
  assert.equal(coalesced.length, 5, 'one transaction emits one hint per row and audience')
  const api = contactsApp(prisma, seed)
  t.after(() => api.app.close())
  assert.equal((await api.get(`/api/v1/comms/contact-lists/${list.id}`)).statusCode, 404)
  api.as(seed.outsider.id)
  const read = await api.get(`/api/v1/comms/contact-lists/${list.id}`)
  assert.equal(read.statusCode, 200)
  assert.equal(read.json().data.name, 'Renamed')
  assert.equal((await api.get('/api/v1/comms/contact-lists/not-an-id')).statusCode, 400)
})

test('an owner/team scope requires the owner, selected team and live team admission together', async () => {
  const org = '84000000-0000-4000-8000-000000000001'
  const user = '84000000-0000-4000-8000-000000000002'
  const team = '84000000-0000-4000-8000-000000000003'
  const own = WsScopeSchema.parse({ kind: 'user', organizationId: org, userId: user })
  const bound = WsScopeSchema.parse({ ...own, teamId: team })
  const selected = WsScopeSchema.parse({ kind: 'team', organizationId: org, teamId: team })
  const deliver = (connectionScopes: typeof own[], live = true) => shouldDeliverWsNotification({
    connectionScopes, notificationScopes: [bound], canAccessAgent: async () => false,
    canAccessChannel: async () => false, canAccessOrganization: async () => true, canAccessTeam: async () => live,
  })
  assert.equal(await deliver([own, selected]), true)
  assert.equal(await deliver([own]), false)
  assert.equal(await deliver([own, selected], false), false)
  assert.equal(await deliver([selected]), false)
})

dbTest('worker-owned endpoint labels, private mailbox creation and CRM revisions publish precise audiences', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const listener = new Client({ connectionString: process.env.DATABASE_URL })
  await listener.connect(); await listener.query('LISTEN nessie_realtime')
  const messages: Array<{ scopes: unknown[]; message: { data: { kind: string; id: string; source?: string } } }> = []
  listener.on('notification', (event) => { if (event.payload) messages.push(JSON.parse(event.payload)) })
  t.after(async () => { await listener.end(); await seed.cleanup(); await prisma.$disconnect() })
  const waitFor = async (kind: string, id: string) => {
    const start = Date.now()
    while (!messages.some((event) => event.message.data.kind === kind && event.message.data.id === id)
      && Date.now() - start < 2000) await new Promise((done) => setTimeout(done, 10))
    return messages.filter((event) => event.message.data.kind === kind && event.message.data.id === id)
  }
  await prisma.commsEndpoint.update({ where: { id: seed.endpoints.mail.id }, data: { label: 'Worker changed the label' } })
  const endpoint = await waitFor('comms-endpoint', seed.endpoints.mail.id)
  assert.deepEqual(endpoint[0]?.message.data, { kind: 'comms-endpoint', id: seed.endpoints.mail.id })
  assert.deepEqual(endpoint[0]?.scopes, [{ kind: 'team', organizationId: seed.organizationId, teamId: seed.teamA }])
  await prisma.commsEndpoint.update({ where: { id: seed.endpoints.mail.id }, data: { historyCursor: 'cursor-only' } })
  const google = await prisma.commsConnection.create({ data: {
    organizationId: seed.organizationId, teamId: seed.teamA, ownerUserId: seed.manager.id,
    provider: 'google', externalTenantId: 'test', externalUserId: 'reader@example.test',
  } })
  const bound = await waitFor('connected-mail-account', google.id)
  assert.deepEqual(bound[0]?.message.data, { kind: 'connected-mail-account', id: google.id, source: 'gmail' })
  assert.deepEqual(bound[0]?.scopes, [{ kind: 'user', organizationId: seed.organizationId,
    userId: seed.manager.id, teamId: seed.teamA }])
  assert.equal(messages.filter((event) => event.message.data.id === seed.endpoints.mail.id).length, 1,
    'provider cursors must not generate metadata reads')
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId: seed.organizationId, ownerUserId: seed.manager.id, label: 'Private name', address: 'private@example.test',
    imapHost: 'imap.example.test', imapPort: 993, smtpHost: 'smtp.example.test', smtpPort: 587, username: 'private',
  } })
  const privateMail = await waitFor('connected-mail-account', mailbox.id)
  assert.deepEqual(privateMail[0]?.scopes, [{ kind: 'user', organizationId: seed.organizationId, userId: seed.manager.id }])
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  const stages = await waitFor('crm-stages', seed.teamA)
  assert.deepEqual(stages[0]?.message.data, { kind: 'crm-stages', id: seed.teamA })
  await prisma.commsCrmAuthority.delete({ where: { id: authority.id } })
  await seed.authority(seed.teamA, 'hubspot')
  await listener.query('SELECT 1')
  assert.ok(!JSON.stringify(messages).includes('Private name'))
  assert.ok(!JSON.stringify(messages).includes('reader@example.test'))
})


dbTest('exact endpoint, mail and CRM presenters retain selected-team and owner entitlement', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const app = Fastify()
  let actor = actorFor(seed.organizationId, seed.manager.id)
  const deps = { prisma, encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => actor, requireUserActor: () => true,
    config: { mode: 'local', integrations: {} },
  } as unknown as RouteDeps
  registerCustomerCommsEndpointRoutes(app, deps)
  registerConnectedMailRoutes(app, deps)
  registerCommsOverviewRoutes(app, deps, async () => ({ state: 'not_configured' }),
    async () => ({ state: 'ready', teamId: seed.teamA, provider: 'deepcrm', stages: [{ key: 'lead', label: 'Lead' }] }))
  t.after(async () => { await app.close(); await seed.cleanup(); await prisma.$disconnect() })
  await seed.authority(seed.teamA, 'deepcrm')
  const google = await prisma.commsConnection.create({ data: {
    organizationId: seed.organizationId, teamId: seed.teamA, ownerUserId: seed.manager.id,
    provider: 'google', externalTenantId: 'test', externalUserId: 'reader@example.test',
  } })
  const get = (url: string) => app.inject({ method: 'GET', url })
  assert.equal((await get(`/api/v1/comms/endpoints/${seed.endpoints.mail.id}`)).statusCode, 200)
  assert.equal((await get(`/api/v1/comms/endpoints/${seed.endpoints.sales.id}`)).statusCode, 404)
  assert.equal((await get(`/api/v1/comms/mail/accounts/gmail/${google.id}`)).statusCode, 200)
  assert.equal((await get(`/api/v1/comms/overview/stages/${seed.teamA}`)).statusCode, 200)
  assert.equal((await get(`/api/v1/comms/overview/stages/${seed.teamB}`)).statusCode, 404)
  actor = actorFor(seed.organizationId, seed.responder.id)
  assert.equal((await get(`/api/v1/comms/mail/accounts/gmail/${google.id}`)).statusCode, 404)
  actor = actorFor(seed.organizationId, seed.outsider.id)
  assert.equal((await get(`/api/v1/comms/endpoints/${seed.endpoints.mail.id}`)).statusCode, 404)
  assert.equal((await get(`/api/v1/comms/endpoints/${seed.endpoints.sales.id}`)).statusCode, 200)
  assert.equal((await get(`/api/v1/comms/overview/stages/${seed.teamA}`)).statusCode, 404)
})
