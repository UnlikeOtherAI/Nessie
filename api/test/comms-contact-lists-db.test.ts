import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CommsContactListMembersResultSchema, CommsContactListResponseSchema, CommsContactListsResponseSchema } from '@nessie/schemas'

import { contactsApp, crmRecord, ORIGIN, seedContacts, stubCrm } from './comms-contacts-fixture.js'

/**
 * Contact lists (docs/standards/comms-contact-lists.md) against real Postgres
 * and a stub CRM: a list is its team's, a member is a CRM record read live as
 * the caller, and another team's list answers as a missing one.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  t.after(async () => { await seed.cleanup(); await prisma.$disconnect() })
  const crm = stubCrm()
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  await seed.authority(seed.teamB, 'deepcrm')
  for (const [id, name] of [['r1', 'Jana Nováková'], ['r2', 'Marek Horák'], ['r3', '山田 太郎']] as const) {
    crm.records.set(id, crmRecord('deepcrm', id, { displayName: name, emails: [`${id}@example.test`] }))
  }
  const api = contactsApp(prisma, seed, crm)
  const patch = (url: string, payload: unknown) => api.app.inject({ method: 'PATCH', url, headers: { origin: ORIGIN }, payload })
  const lists = async () => CommsContactListsResponseSchema.parse((await api.get('/api/comms/contact-lists')).json().data).lists
  const create = async (name: string) => api.send('POST', '/api/comms/contact-lists', { name })
  return { prisma, seed, crm, api, authority, patch, lists, create }
}

dbTest('a list is the team’s: every member reads and changes it, and another team cannot name it', async (t) => {
  const f = await setup(t)
  const created = await f.create('  Spring newsletter ')
  assert.equal(created.statusCode, 201)
  const list = created.json().data
  assert.equal(list.name, 'Spring newsletter'); assert.equal(list.count, 0)

  // A second list of the name is refused, letter case aside; another team may use it.
  assert.equal((await f.create('spring NEWSLETTER')).json().error.code, 'CONTACT_LIST_NAME_TAKEN')
  f.api.as(f.seed.responder.id)
  assert.deepEqual((await f.lists()).map((row) => row.name), ['Spring newsletter'])
  assert.equal((await f.patch(`/api/comms/contact-lists/${list.id}`, { name: 'Jarní zpravodaj' })).json().data.name, 'Jarní zpravodaj')

  f.api.as(f.seed.outsider.id)
  assert.deepEqual(await f.lists(), [])
  assert.equal((await f.create('Spring newsletter')).statusCode, 201)
  for (const refused of [
    await f.patch(`/api/comms/contact-lists/${list.id}`, { name: 'Taken over' }),
    await f.api.send('DELETE', `/api/comms/contact-lists/${list.id}`, { delete: true }),
    await f.api.send('POST', `/api/comms/contact-lists/${list.id}/members`, { recordIds: ['r1'] }),
    await f.api.send('DELETE', `/api/comms/contact-lists/${list.id}/members`, { recordIds: ['r1'] }),
    await f.api.get(`/api/comms/contacts?listId=${list.id}`),
  ]) {
    assert.equal(refused.statusCode, 404); assert.equal(refused.json().error.code, 'CONTACT_LIST_NOT_FOUND')
  }
  assert.equal((await f.prisma.commsContactList.findUniqueOrThrow({ where: { id: list.id } })).name, 'Jarní zpravodaj')
})

dbTest('members are CRM records the caller can read, added once, and shown live in the Contacts rows', async (t) => {
  const f = await setup(t)
  const list = (await f.create('Workshop guests')).json().data
  const members = `/api/comms/contact-lists/${list.id}/members`
  // A record the CRM hides from this person is left out rather than trusted.
  f.crm.hidden.add('r3')
  const added = CommsContactListMembersResultSchema.parse(
    (await f.api.send('POST', members, { recordIds: ['r1', 'r2', 'r3', 'unknown'] })).json().data)
  assert.equal(added.changed, 2); assert.equal(added.list.count, 2)
  assert.equal((await f.api.send('POST', members, { recordIds: ['r1'] })).json().data.changed, 0)
  // A colleague the CRM does show it to adds it: what each person may read is the CRM's answer to them.
  f.crm.hidden.delete('r3')
  f.api.as(f.seed.responder.id)
  assert.equal((await f.api.send('POST', members, { recordIds: ['r3'] })).json().data.list.count, 3)
  const stored = await f.prisma.commsContactListMember.findMany({ where: { listId: list.id }, orderBy: { addedAt: 'asc' } })
  assert.ok(stored.every((row) => row.authorityId === f.authority.id))
  assert.deepEqual(new Set(stored.map((row) => row.addedByUserId)), new Set([f.seed.manager.id, f.seed.responder.id]))
  // Nothing about the person is kept: the row is the list, the CRM and the record id.
  assert.deepEqual(Object.keys(stored[0]!).sort(),
    ['addedAt', 'addedByUserId', 'authorityId', 'id', 'listId', 'providerRecordId'])

  // One member is a contact who has written in; one is hidden from the reader afterwards.
  const heard = await f.seed.hear(f.seed.endpoints.mail, { provider: 'email', from: 'Jana <r1@example.test>' })
  await f.seed.link(heard.contactId, f.authority.id, 'r1')
  f.crm.hidden.add('r2')
  const page = CommsContactListResponseSchema.parse((await f.api.get(`/api/comms/contacts?listId=${list.id}`)).json().data)
  assert.equal(page.meta.total, 3)
  const byKind = new Map(page.rows.map((row) => [row.kind, row]))
  const contact = byKind.get('contact'); const record = byKind.get('record'); const missing = byKind.get('missing')
  assert.ok(contact?.kind === 'contact' && contact.id === heard.contactId && contact.label === 'Jana Nováková')
  assert.ok(record?.kind === 'record' && record.record.displayName === '山田 太郎')
  assert.ok(missing?.kind === 'missing' && missing.status === 'restricted' && missing.key.recordId === 'r2')

  // Paged by the shared contract; a list is not combined with another filter.
  const first = CommsContactListResponseSchema.parse((await f.api.get(`/api/comms/contacts?listId=${list.id}&limit=2`)).json().data)
  assert.equal(first.rows.length, 2); assert.equal(first.meta.hasMore, true); assert.ok(first.meta.nextCursor)
  const second = CommsContactListResponseSchema.parse((await f.api.get(
    `/api/comms/contacts?listId=${list.id}&limit=2&cursor=${first.meta.nextCursor}`)).json().data)
  assert.equal(second.rows.length, 1); assert.equal(second.meta.hasMore, false); assert.ok(second.meta.prevCursor)
  assert.equal((await f.api.get(`/api/comms/contacts?listId=${list.id}&q=jana`)).statusCode, 400)

  // A hidden member can still be taken out; the list goes with its membership and the CRM is untouched.
  assert.equal((await f.api.send('DELETE', members, { recordIds: ['r2'] })).json().data.list.count, 2)
  assert.equal((await f.api.send('DELETE', `/api/comms/contact-lists/${list.id}`, { delete: true })).statusCode, 204)
  assert.equal(await f.prisma.commsContactListMember.count({ where: { listId: list.id } }), 0)
  assert.equal(f.crm.records.size, 3)
  const audit = await f.prisma.auditLog.findMany({ where: { resourceId: list.id }, select: { action: true } })
  assert.deepEqual(audit.map((row) => row.action).sort(), ['comms.contact_list.created', 'comms.contact_list.deleted',
    'comms.contact_list.members_added', 'comms.contact_list.members_added', 'comms.contact_list.members_removed'])
})

dbTest('a team without a CRM keeps its lists and shows no members; malformed input is refused', async (t) => {
  const f = await setup(t)
  const list = (await f.create('Prague leads')).json().data
  await f.api.send('POST', `/api/comms/contact-lists/${list.id}/members`, { recordIds: ['r1'] })
  await f.prisma.commsCrmAuthority.delete({ where: { id: f.authority.id } })
  assert.deepEqual((await f.lists()).map((row) => [row.name, row.count]), [['Prague leads', 0]])
  assert.deepEqual((await f.api.get(`/api/comms/contacts?listId=${list.id}`)).json().data.rows, [])
  const missingCrmStage = await f.api.get(`/api/comms/contacts?teamId=${f.seed.teamA}&stage=lead`)
  assert.equal(missingCrmStage.statusCode, 404)
  assert.equal(missingCrmStage.json().error.code, 'CRM_SCOPE_NOT_FOUND')
  assert.equal((await f.api.send('POST', `/api/comms/contact-lists/${list.id}/members`, { recordIds: ['r1'] })).json().error.code,
    'CRM_SCOPE_NOT_FOUND')
  assert.equal((await f.create('   ')).statusCode, 400)
  assert.equal((await f.create('x'.repeat(121))).statusCode, 400)
  assert.equal((await f.api.send('POST', `/api/comms/contact-lists/${list.id}/members`, { recordIds: [] })).statusCode, 400)
  assert.equal((await f.api.send('DELETE', `/api/comms/contact-lists/${list.id}`, {})).statusCode, 400)
})
