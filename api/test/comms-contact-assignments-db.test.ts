import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { CommsContactAssignResultSchema, CommsContactDetailSchema } from '@nessie/schemas'

import type { CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'
import { CrmRecordError } from '../src/services/comms/crm-records/provider.js'
import { contactsApp, crmRecord, seedContacts, stubCrm } from './comms-contacts-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

const recordProvider = (kind: 'contacts' | 'businesses' | 'objects', hidden: Set<string>,
  reads: string[] = []): CrmRecordProvider => {
  const unused = async (): Promise<never> => { throw new Error('Unexpected CRM mutation') }
  return {
    schema: async () => ({ objectId: kind === 'contacts' ? '0-1' : kind === 'businesses' ? '0-2' : '0-3',
      objectType: kind, nameField: 'name', schemaVersion: 'test', fields: [] }),
    list: async () => ({ records: [], nextCursor: null }),
    get: async (id) => {
      reads.push(id)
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
  const crm = stubCrm()
  crm.records.set('p1', crmRecord('hubspot', 'p1', { displayName: 'Person p1' }))
  const api = contactsApp(prisma, seed, crm, async ({ kind }) =>
    recordProvider(kind === 'businesses' ? 'businesses' : 'contacts', hidden))
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'Alice <alice@example.test>' })
    const phone = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '447123456789' })
    const other = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'office@example.test' })
    const path = (contactId: string, identityId: string) =>
      `/api/v1/comms/contacts/${contactId}/identities/${identityId}/assignment`
    const put = (contactId: string, identityId: string, revision: number,
      expectedTarget: unknown, target: unknown, requestId = randomUUID()) =>
      api.send('PUT', path(contactId, identityId), { requestId, expectedRevision: revision,
        expectedTarget, target })
    const person = { kind: 'person', provider: 'hubspot', objectId: '0-1', recordId: 'p1' }
    const business = { kind: 'business', provider: 'hubspot', objectId: '0-2', recordId: 'b1' }
    const first = CommsContactAssignResultSchema.parse((await put(email.contactId, email.id, 1,
      null, person)).json().data)
    assert.equal(first.contactId, email.contactId)
    assert.equal(first.target?.objectId, '0-1')
    assert.equal(first.target?.label, 'Person p1')
    const same = await put(email.contactId, email.id, first.revision, person, person)
    assert.equal(same.statusCode, 200, same.body)
    assert.equal(same.json().data.revision, first.revision)
    assert.equal(await prisma.commsContactIdentityAssignment.count({ where: { identityId: email.id } }), 1,
      'same target is a true no-op')
    const key = randomUUID()
    const secondResponse = await put(phone.contactId, phone.id, 1, null, person, key)
    assert.equal(secondResponse.statusCode, 200, secondResponse.body)
    const second = CommsContactAssignResultSchema.parse(secondResponse.json().data)
    assert.equal(second.contactId, email.contactId, 'same CRM person groups the two identities')
    assert.deepEqual(CommsContactAssignResultSchema.parse((await put(phone.contactId, phone.id,
      1, null, person, key)).json().data), second, 'same request returns the committed receipt')
    const reused = await put(phone.contactId, phone.id, 1, null, business, key)
    assert.equal(reused.statusCode, 409)
    assert.equal(reused.json().error.code, 'CONTACT_REQUEST_REUSED')
    assert.equal((await prisma.commsContact.findUniqueOrThrow({ where: { id: phone.contactId } })).mergedIntoId,
      email.contactId)
    const grouped = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${email.contactId}`)).json().data)
    assert.equal(grouped.status, 'ready')
    if (grouped.status !== 'ready') throw new Error('Expected current contact')
    assert.equal(grouped.contact.label, 'Person p1')
    assert.equal(grouped.contact.identities.length, 2)
    assert.ok(grouped.contact.identities.every((row) => row.assignment?.recordId === 'p1'))
    const personRows = await api.get(`/api/v1/comms/contact-assignments?teamId=${seed.teamA}&kind=person&provider=hubspot&objectId=0-1&recordId=p1`)
    assert.equal(personRows.statusCode, 200, personRows.body)
    assert.deepEqual(new Set(personRows.json().data.identities.map((row: { id: string }) => row.id)),
      new Set([email.id, phone.id]))

    const empty = await put(other.contactId, other.id, 1, null, null)
    assert.equal(empty.statusCode, 200, empty.body)
    assert.equal(empty.json().data.contactId, other.contactId)
    assert.equal(await prisma.commsContactIdentityAssignment.count({ where: { identityId: other.id } }), 0,
      'unassigning an unassigned sender changes no grouping or history')
    const businessResponse = await put(other.contactId, other.id, 1, null, business)
    assert.equal(businessResponse.statusCode, 200, businessResponse.body)
    const businessResult = CommsContactAssignResultSchema.parse(businessResponse.json().data)
    assert.equal(businessResult.target?.objectId, '0-2')
    assert.equal(await prisma.commsContactRecordLink.count({ where: {
      contactId: other.contactId, revokedAt: null,
    } }), 0, 'a business alone does not create a person link')
    const businessRows = await api.get(`/api/v1/comms/contact-assignments?teamId=${seed.teamA}&kind=business&provider=hubspot&objectId=0-2&recordId=b1`)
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
  const reads: string[] = []
  const api = contactsApp(prisma, seed, stubCrm(), async ({ kind }) =>
    recordProvider(kind === 'businesses' ? 'businesses' : 'contacts', hidden, reads))
  try {
    const authority = await seed.authority(seed.teamA, 'deepcrm')
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'Jana <jana@example.test>' })
    const path = `/api/v1/comms/contacts/${email.contactId}/identities/${email.id}/assignment`
    const request = (expectedRevision: number, expectedTarget: unknown, target: unknown) =>
      api.send('PUT', path, { requestId: randomUUID(), expectedRevision, expectedTarget, target })
    const person = { kind: 'person', provider: 'deepcrm', objectId: '0-1', recordId: 'p1' }
    api.as(seed.responder.id)
    assert.equal((await request(1, null, person)).statusCode, 403)
    assert.deepEqual(reads, [], 'a nonmanager cannot probe whether a CRM target exists')
    api.as(seed.outsider.id)
    assert.equal((await request(1, null, person)).statusCode, 404)
    assert.equal((await api.get(`/api/v1/comms/contact-assignments?teamId=${seed.teamA}&kind=person&provider=deepcrm&objectId=0-1&recordId=p1`)).statusCode, 404)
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
    const stale = await request(2, person, { kind: 'person', provider: 'hubspot', objectId: '0-1', recordId: 'p2' })
    assert.equal(stale.statusCode, 409, stale.body)
    assert.equal(await prisma.commsContactIdentityAssignment.count({ where: {
      identityId: email.id, revokedAt: null,
    } }), 1)
  } finally {
    await api.app.close()
    await seed.cleanup()
  }
})

dbTest('location and business assignments keep identical CRM record ids distinct', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed, stubCrm(), async ({ kind }) =>
    recordProvider(kind === 'objects' ? 'objects' : kind === 'businesses' ? 'businesses' : 'contacts',
      new Set()))
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    await prisma.commsCrmAuthority.update({ where: { id: authority.id }, data: {
      profileModel: { version: 1, objects: { person: '0-1', business: '0-2', location: '0-3' },
        relations: {}, presentations: [] },
    } })
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'office@example.test' })
    const phone = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '447123456788' })
    const location = { kind: 'location', provider: 'hubspot', objectId: '0-3', recordId: 'same-id' }
    const business = { kind: 'business', provider: 'hubspot', objectId: '0-2', recordId: 'same-id' }
    const put = (contactId: string, identityId: string, target: unknown) => api.send('PUT',
      `/api/v1/comms/contacts/${contactId}/identities/${identityId}/assignment`,
      { requestId: randomUUID(), expectedRevision: 1, expectedTarget: null, target })
    assert.equal((await put(email.contactId, email.id, location)).statusCode, 200)
    assert.equal((await put(phone.contactId, phone.id, business)).statusCode, 200)
    const reverse = (key: typeof location) => api.get('/api/v1/comms/contact-assignments?'
      + new URLSearchParams({ teamId: seed.teamA, ...key }))
    assert.deepEqual((await reverse(location)).json().data.identities.map((row: { id: string }) => row.id),
      [email.id])
    assert.deepEqual((await reverse(business)).json().data.identities.map((row: { id: string }) => row.id),
      [phone.id])
    assert.equal((await put(email.contactId, email.id, { ...location, objectId: '0-2' })).statusCode, 404)
  } finally {
    await api.app.close()
    await seed.cleanup()
  }
})

dbTest('a legacy person-linked group exposes its effective owner and isolates one corrected address', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  crm.records.set('legacy-person', crmRecord('hubspot', 'legacy-person', { displayName: 'Legacy Person' }))
  const api = contactsApp(prisma, seed, crm, async ({ kind }) =>
    recordProvider(kind === 'businesses' ? 'businesses' : 'contacts', new Set()))
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const email = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'legacy@example.test' })
    const phone = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '447987654321' })
    await seed.link(email.contactId, authority.id, 'legacy-person')
    const merged = await api.send('POST', `/api/v1/comms/contacts/${email.contactId}/merge`, {
      mergedContactId: phone.contactId, survivorRevision: 1, mergedRevision: 1,
    })
    assert.equal(merged.statusCode, 200, merged.body)
    const before = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${email.contactId}`)).json().data)
    assert.equal(before.status, 'ready')
    if (before.status !== 'ready') throw new Error('Expected legacy contact')
    assert.ok(before.contact.identities.every((row) => row.assignment?.recordId === 'legacy-person'))
    const changed = await api.send('PUT',
      `/api/v1/comms/contacts/${email.contactId}/identities/${phone.id}/assignment`, {
        requestId: randomUUID(), expectedRevision: before.contact.revision,
        expectedTarget: { kind: 'person', provider: 'hubspot', objectId: 'contacts', recordId: 'legacy-person' },
        target: { kind: 'business', provider: 'hubspot', objectId: '0-2', recordId: 'office' },
      })
    assert.equal(changed.statusCode, 200, changed.body)
    const result = CommsContactAssignResultSchema.parse(changed.json().data)
    assert.notEqual(result.contactId, email.contactId)
    const after = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${email.contactId}`)).json().data)
    assert.equal(after.status, 'ready')
    if (after.status !== 'ready') throw new Error('Expected remaining contact')
    assert.deepEqual(after.contact.identities.map((row) => row.id), [email.id])
    assert.equal(after.contact.identities[0]!.assignment?.recordId, 'legacy-person')
    assert.equal(after.contact.recordLink?.status, 'ready')
  } finally {
    await api.app.close()
    await seed.cleanup()
  }
})
