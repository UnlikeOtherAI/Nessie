import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'
import { contactsApp, seedContacts } from './comms-contacts-fixture.js'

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
  const api = contactsApp(prisma, seed)
  t.after(() => api.app.close())
  assert.equal((await api.get(`/api/comms/contact-lists/${list.id}`)).statusCode, 404)
  api.as(seed.outsider.id)
  const read = await api.get(`/api/comms/contact-lists/${list.id}`)
  assert.equal(read.statusCode, 200)
  assert.equal(read.json().data.name, 'Renamed')
  assert.equal((await api.get('/api/comms/contact-lists/not-an-id')).statusCode, 400)
})

import { shouldDeliverWsNotification } from '../src/realtime/notification-delivery.js'
import { WsScopeSchema } from '@nessie/schemas'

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
