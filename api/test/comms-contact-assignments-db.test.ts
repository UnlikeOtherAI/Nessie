import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { CommsContactAssignResultSchema, CommsContactDetailSchema } from '@nessie/schemas'

import type { CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { contactsApp, seedContacts, stubCrm } from './comms-contacts-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

const recordProvider = (kind: 'contacts' | 'businesses', hidden: Set<string>): CrmRecordProvider => {
  const unused = async (): Promise<never> => { throw new Error('Unexpected CRM mutation') }
  return {
    schema: async () => ({ objectId: kind === 'contacts' ? '0-1' : '0-2',
      objectType: kind, nameField: 'name', schemaVersion: 'test', fields: [] }),
    list: async () => ({ records: [], nextCursor: null }),
    get: async (id) => {
      if (hidden.has(id)) throw new CrmRecordError(404, 'CRM_RECORD_NOT_FOUND')
      return { id, displayName: `${kind === 'contacts' ? 'Person' : 'Business'} ${id}`,
        version: '1', values: {}, redactedKeys: [] }
    },
    create: unused, update: unused, defineField: unused, updateField: unused, archiveField: unused,
  }
}

dbTest('individual person and business assignments preserve siblings, retry receipts and reverse lookup', async () => {
  const seed = await seedContacts(prisma)
  const hidden = new Set<string>()
  const api = contactsApp(prisma, seed, stubCrm(), async ({ kind }) =>
    recordProvider(kind === 'businesses' ? 'businesses' : 'contacts', hidden))
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'Alice <alice@example.test>' })
    const phone = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '447123456789' })
    const other = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'office@example.test' })
    const path = (contactId: string, identityId: string) =>
      `/api/comms/contacts/${contactId}/identities/${identityId}/assignment`
    const put = (contactId: string, identityId: string, revision: number,
      expectedTarget: unknown, target: unknown, requestId = randomUUID()) =>
      api.send('PUT', path(contactId, identityId), { requestId, expectedRevision: revision,
        expectedTarget, target })
    const person = { kind: 'person', provider: 'hubspot', recordId: 'p1' }
    const business = { kind: 'business', provider: 'hubspot', recordId: 'b1' }
    const first = CommsContactAssignResultSchema.parse((await put(email.contactId, email.id, 1,
      null, person)).json().data)
    assert.equal(first.contactId, email.contactId)
    assert.equal(first.target?.objectId, '0-1')
    assert.equal(first.target?.label, 'Person p1')
    const key = randomUUID()
    const secondResponse = await put(phone.contactId, phone.id, 1, null, person, key)
    assert.equal(secondResponse.statusCode, 200, secondResponse.body)
    const second = CommsContactAssignResultSchema.parse(secondResponse.json().data)
    assert.equal(second.contactId, email.contactId, 'same CRM person groups the two identities')
    assert.deepEqual(CommsContactAssignResultSchema.parse((await put(phone.contactId, phone.id,
      1, null, person, key)).json().data), second, 'same request returns the committed receipt')
    assert.equal((await prisma.commsContact.findUniqueOrThrow({ where: { id: phone.contactId } })).mergedIntoId,
      email.contactId)
    const grouped = CommsContactDetailSchema.parse((await api.get(`/api/comms/contacts/${email.contactId}`)).json().data)
    assert.equal(grouped.status, 'ready')
    if (grouped.status !== 'ready') throw new Error('Expected current contact')
    assert.equal(grouped.contact.identities.length, 2)
    assert.ok(grouped.contact.identities.every((row) => row.assignment?.recordId === 'p1'))
    const personRows = await api.get(`/api/comms/contact-assignments?teamId=${seed.teamA}&kind=person&provider=hubspot&recordId=p1`)
    assert.equal(personRows.statusCode, 200, personRows.body)
    assert.deepEqual(new Set(personRows.json().data.identities.map((row: { id: string }) => row.id)),
      new Set([email.id, phone.id]))

    const businessResponse = await put(other.contactId, other.id, 1, null, business)
    assert.equal(businessResponse.statusCode, 200, businessResponse.body)
    const businessResult = CommsContactAssignResultSchema.parse(businessResponse.json().data)
    assert.equal(businessResult.target?.objectId, '0-2')
    assert.equal(await prisma.commsContactRecordLink.count({ where: {
      contactId: other.contactId, revokedAt: null,
    } }), 0, 'a business alone does not create a person link')
    const businessRows = await api.get(`/api/comms/contact-assignments?teamId=${seed.teamA}&kind=business&provider=hubspot&recordId=b1`)
    assert.deepEqual(businessRows.json().data.identities.map((row: { id: string }) => row.id), [other.id])

    const moved = await put(email.contactId, phone.id, second.revision, person, business)
    assert.equal(moved.statusCode, 200, moved.body)
    const businessPhone = CommsContactAssignResultSchema.parse(moved.json().data)
    assert.notEqual(businessPhone.contactId, email.contactId, 'changing one address isolates it')
    const remaining = await prisma.commsContactIdentity.findMany({ where: { contactId: email.contactId } })
    assert.deepEqual(remaining.map((row) => row.id), [email.id])
    assert.equal((await prisma.commsContactRecordLink.findFirstOrThrow({ where: {
      contactId: email.contactId, revokedAt: null,
    } })).providerRecordId, 'p1', 'the sibling keeps its person link')
    const cleared = await put(businessPhone.contactId, phone.id, businessPhone.revision, business, null)
    assert.equal(cleared.statusCode, 200, cleared.body)
    assert.equal(CommsContactAssignResultSchema.parse(cleared.json().data).target, null)
    assert.equal(await prisma.commsContactIdentityAssignment.count({ where: {
      identityId: phone.id,
    } }), 3, 'prior decisions are retained')
    assert.equal(await prisma.commsActivity.count({ where: {
      organizationId: seed.organizationId, kind: 'identity_assigned',
    } }), 5)
    assert.equal(authority.teamId, seed.teamA)
  } finally {
    await api.app.close()
    await seed.cleanup()
  }
})

dbTest('assignment refuses stale state, hidden records, nonmanagers, foreign teams and authority switches', async () => {
  const seed = await seedContacts(prisma)
  const hidden = new Set(['hidden'])
  const api = contactsApp(prisma, seed, stubCrm(), async ({ kind }) =>
    recordProvider(kind === 'businesses' ? 'businesses' : 'contacts', hidden))
  try {
    const authority = await seed.authority(seed.teamA, 'deepcrm')
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'Jana <jana@example.test>' })
    const path = `/api/comms/contacts/${email.contactId}/identities/${email.id}/assignment`
    const request = (expectedRevision: number, expectedTarget: unknown, target: unknown) =>
      api.send('PUT', path, { requestId: randomUUID(), expectedRevision, expectedTarget, target })
    const person = { kind: 'person', provider: 'deepcrm', recordId: 'p1' }
    api.as(seed.responder.id)
    assert.equal((await request(1, null, person)).statusCode, 403)
    api.as(seed.outsider.id)
    assert.equal((await request(1, null, person)).statusCode, 404)
    assert.equal((await api.get(`/api/comms/contact-assignments?teamId=${seed.teamA}&kind=person&provider=deepcrm&recordId=p1`)).statusCode, 404)
    api.as(seed.manager.id)
    assert.equal((await request(1, null, { ...person, recordId: 'hidden' })).statusCode, 404)
    assert.equal((await request(2, null, person)).statusCode, 409)
    const assigned = await request(1, null, person)
    assert.equal(assigned.statusCode, 200, assigned.body)
    assert.equal((await request(2, null, person)).statusCode, 409,
      'old expected target cannot overwrite an assignment')
    await prisma.commsCrmAuthority.update({ where: { id: authority.id }, data: {
      provider: 'hubspot', connectionRef: 'switched',
    } })
    const stale = await request(2, person, { kind: 'person', provider: 'hubspot', recordId: 'p2' })
    assert.equal(stale.statusCode, 409, stale.body)
    assert.equal(await prisma.commsContactIdentityAssignment.count({ where: {
      identityId: email.id, revokedAt: null,
    } }), 1)
  } finally {
    await api.app.close()
    await seed.cleanup()
  }
})
