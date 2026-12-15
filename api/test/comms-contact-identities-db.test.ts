import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactCountsSchema,
  CommsContactListResponseSchema,
  type CommsContactEvidence,
  type CommsContactListRow,
} from '@nessie/schemas'
import {
  contactNameContentHash,
  evaluateLocalContactEvidence,
  syncCommsMailboxEndpoint,
  type listConnectedMailThreads,
  type readConnectedMailConversation,
} from '@nessie/team-admin'

import { contactsApp, crmRecord, seedContacts, stubCrm, UOA_IDENTITY } from './comms-contacts-fixture.js'
import { enableCommsMonitor, withFixture } from './comms-fixture.js'

/**
 * Channel identities and the contacts that group them
 * (docs/plans/2026-09-28-comms/contact-identities/delivery.md §4, cases 1, 2,
 * 5, 22 and the intake half of 23), and the People list that joins them to
 * the CRM's people (docs/plans/2026-10-16-clients-people-list.md §1, §5).
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

/** A provider page of threads, each from the sender named, through the stub mailbox reader. */
const mailDeps = (threads: Array<{ id: string; from: string }>, origin?: { userId: string }) => ({
  encryptionSecret: 'unused',
  threadTokenSecret: 'unused',
  authorizeRead: async () => 'allowed' as const,
  listThreads: (async () => ({
    items: threads.map((thread) => ({
      id: thread.id, from: thread.from, subject: 'Hello', snippet: 'Hello',
      receivedAt: new Date().toISOString(), unread: true, hasAttachments: false, messageCount: 1,
    })),
  })) as typeof listConnectedMailThreads,
  readThread: (async (_prisma, _actor, input) => {
    const thread = threads.find((row) => row.id === input.threadId)!
    return {
      id: thread.id,
      earlierMessagesMayExist: false,
      messages: [{
        id: `${thread.id}-1`, messageId: `${thread.id}@example.test`, threadId: thread.id,
        from: thread.from, to: ['help@example.test'], cc: [], subject: 'Hello',
        receivedAt: new Date().toISOString(), arrivedAt: new Date().toISOString(), body: 'Hello', bodyFormat: 'text' as const,
        blockedRemoteContent: false, attachments: [], inReplyTo: null,
      }],
    }
  }) as typeof readConnectedMailConversation,
  ...(origin ? { contactNames: {
    embeddingModel: 'test-contact-names', origin: { userId: origin.userId, uoaIdentity: UOA_IDENTITY },
  } } : {}),
})

dbTest('the intake captures one identity per address, reuses it, and refuses an address with whitespace', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { organizationId, memberId, endpointId, teamId } = fixture
    const sync = (threads: Array<{ id: string; from: string }>) => syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: false, monitorOnly: true,
    }, mailDeps(threads, { userId: memberId }))

    const first = await sync([{ id: 'thread-jana', from: '"Jana Nováková" <jana@example.cz>' }])
    assert.equal(first.createdIdentityIds.length, 1)
    const identity = await prisma.commsContactIdentity.findUniqueOrThrow({
      where: { id: first.createdIdentityIds[0]! },
    })
    assert.equal(identity.senderKey, 'jana@example.cz')
    assert.equal(identity.senderLabel, 'Jana Nováková')
    assert.equal(identity.nameKey, 'jana nováková')
    assert.equal(identity.teamId, teamId, 'the contact belongs to the receiving endpoint’s team')
    const stream = await prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId, externalStreamId: 'thread-jana' } },
    })
    assert.equal(stream.identityId, identity.id)

    // The name projection is claimed in the intake's transaction, with the
    // label's hash, the caller's model and the sync's origin.
    const claim = await prisma.commsContactNameEmbedding.findUniqueOrThrow({ where: { identityId: identity.id } })
    assert.equal(claim.status, 'pending')
    assert.equal(claim.embeddingModel, 'test-contact-names')
    assert.equal(claim.contentHash, contactNameContentHash('Jana Nováková'))
    const [job] = await prisma.$queryRaw<Array<{ payload: { origin?: { userId: string } } }>>(Prisma.sql`
      SELECT payload FROM queue_jobs
      WHERE topic = ${COMMS_CONTACT_NAME_EMBED_TOPIC} AND payload->>'identityId' = ${identity.id}
    `)
    assert.equal(job?.payload.origin?.userId, memberId)

    const second = await sync([{ id: 'thread-jana-2', from: 'JANA@example.cz' }])
    assert.deepEqual(second.createdIdentityIds, [], 'a second thread from the same address reuses it')
    const reused = await prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId, externalStreamId: 'thread-jana-2' } },
    })
    assert.equal(reused.identityId, identity.id)
    assert.equal(await prisma.commsContact.count({ where: { organizationId } }), 1)
    assert.equal((await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: identity.id } })).senderLabel,
      'Jana Nováková', 'a bare address carries no name to replace the one heard before')

    const refused = await sync([{ id: 'thread-bad', from: '"Bad" <jana nováková@example.cz>' }])
    assert.deepEqual(refused.createdIdentityIds, [])
    const unknown = await prisma.commsStream.findUniqueOrThrow({
      where: { endpointId_externalStreamId: { endpointId, externalStreamId: 'thread-bad' } },
    })
    assert.equal(unknown.identityId, null, 'an address with whitespace inside makes no identity')
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${organizationId}`)
  })
})

dbTest('contacts never cross a team: one address in two teams is two contacts, each seen only in its team', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const a = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'shared@example.cz' })
    const b = await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'shared@example.cz' })
    assert.notEqual(a.contactId, b.contactId)

    const listed = await api.get('/api/v1/comms/contacts')
    assert.equal(listed.statusCode, 200, listed.body)
    const rows = CommsContactListResponseSchema.parse(listed.json().data).rows
    assert.deepEqual(rows.map((row) => row.kind === 'contact' && row.id), [a.contactId])
    assert.equal((await api.get(`/api/v1/comms/contacts?teamId=${seed.teamB}`)).statusCode, 404)
    assert.equal((await api.get(`/api/v1/comms/contacts/${b.contactId}`)).statusCode, 404)

    const contact = await prisma.commsContact.findUniqueOrThrow({ where: { id: a.contactId } })
    const other = await prisma.commsContact.findUniqueOrThrow({ where: { id: b.contactId } })
    const merge = await api.send('POST', `/api/v1/comms/contacts/${a.contactId}/merge`, {
      mergedContactId: b.contactId, survivorRevision: contact.revision, mergedRevision: other.revision,
    })
    assert.equal(merge.statusCode, 404, 'a contact in a team the caller cannot see is not found, not in conflict')
    assert.equal(merge.json().error.code, 'CONTACT_NOT_FOUND')
  } finally {
    await seed.cleanup()
  }
})

dbTest('the same Instagram username under two business accounts is evidence; a different one is not', async () => {
  const seed = await seedContacts(prisma)
  try {
    const one = await seed.hear(seed.endpoints.brandOne, {
      provider: 'instagram', igsid: '1784-one', username: 'KiloFan', profileName: null,
    })
    const two = await seed.hear(seed.endpoints.brandTwo, {
      provider: 'instagram', igsid: '1784-two', username: 'kilofan', profileName: null,
    })
    const three = await seed.hear(seed.endpoints.brandOne, {
      provider: 'instagram', igsid: '1784-three', username: 'kilofan2', profileName: null,
    })
    for (const identity of [one, two, three]) await evaluateLocalContactEvidence(prisma, identity.id)
    const rows = await prisma.commsContactSuggestion.findMany({ where: { teamId: seed.teamA } })
    assert.equal(rows.length, 1, 'one claim for the pair, whichever side was evaluated first')
    assert.deepEqual(new Set([rows[0]!.contactId, rows[0]!.otherContactId]), new Set([one.contactId, two.contactId]))
    // Without a profile name the username is also the name the channel shows.
    const evidence = rows[0]!.evidence as CommsContactEvidence[]
    assert.ok(evidence.some((entry) => entry.kind === 'instagram_handle'))
  } finally {
    await seed.cleanup()
  }
})

dbTest('an exact name pairs identities of different contacts in one team, and nothing else', async () => {
  const seed = await seedContacts(prisma)
  try {
    const first = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana Nováková" <jana@example.cz>' })
    // A second identity of the same contact with the same name is not a pair.
    const own = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000001', profileName: 'Jana Nováková' })
    await prisma.commsContactIdentity.update({ where: { id: own.id }, data: { contactId: first.contactId } })
    assert.equal(await evaluateLocalContactEvidence(prisma, own.id), 0)
    // The same name in another team is not a pair either.
    const elsewhere = await seed.hear(seed.endpoints.sales, { provider: 'email', from: '"Jana Nováková" <jana@sales.cz>' })
    assert.equal(await evaluateLocalContactEvidence(prisma, elsewhere.id), 0)
    assert.equal(await prisma.commsContactSuggestion.count({ where: { organizationId: seed.organizationId } }), 0)
    // A different contact of team A with the same name is.
    const other = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000002', profileName: '  JANA  NOVÁKOVÁ ' })
    assert.equal(await evaluateLocalContactEvidence(prisma, other.id), 2, 'both identities of the first contact match')
    const rows = await prisma.commsContactSuggestion.findMany({ where: { organizationId: seed.organizationId } })
    assert.equal(rows.length, 1)
    assert.deepEqual((rows[0]!.evidence as CommsContactEvidence[]).map((entry) => entry.kind).sort(),
      ['exact_name', 'exact_name'])
  } finally {
    await seed.cleanup()
  }
})

/** A list page's rows as `kind:id`, so a contact and a record read alike. */
const rowKeys = (rows: CommsContactListRow[]): string[] => rows.map((row) => row.kind === 'contact'
  ? `contact:${row.id}` : row.kind === 'record' ? `record:${row.record.key.recordId}` : `missing:${row.key.recordId}`)

dbTest('People is the team’s CRM people in its order, a linked one shown as its contact, searched in the CRM', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  for (const [id, name] of [['r1', 'Jana Nováková'], ['r2', 'Marek Horák'], ['r3', '山田 太郎']] as const) {
    crm.records.set(id, crmRecord('hubspot', id, { displayName: name, lifecycle: 'lead' }))
  }
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const elsewhere = await seed.authority(seed.teamB, 'hubspot')
    const jana = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana N." <jana@example.cz>' })
    const petr = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000009', profileName: 'Petr Svoboda' })
    await seed.link(jana.contactId, authority.id, 'r1')
    // Another team's contacts never stand for this team's people, whichever CRM their link names.
    const sales = await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'marek@sales.cz' })
    await seed.link(sales.contactId, elsewhere.id, 'r2')
    const stray = await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'yamada@sales.cz' })
    await seed.link(stray.contactId, authority.id, 'r3')
    const page = async (url: string) => {
      const response = await api.get(url)
      assert.equal(response.statusCode, 200, response.body)
      return CommsContactListResponseSchema.parse(response.json().data)
    }

    const people = await page('/api/v1/comms/contacts')
    assert.equal(crm.calls.filter((call) => call.method === 'get').length, 0, 'the CRM page already supplied the linked record')
    assert.deepEqual(rowKeys(people.rows), [`contact:${jana.contactId}`, 'record:r2', 'record:r3'])
    const [linked] = people.rows
    assert.ok(linked?.kind === 'contact' && linked.recordLink?.status === 'ready')
    assert.equal(linked.label, 'Jana Nováková', 'a linked person is named by the CRM, not the channel')
    assert.equal(linked.lifecycle, 'lead')
    assert.deepEqual(people.meta, { hasMore: false, nextCursor: null, prevCursor: null },
      'a provider page carries no total and pages forwards only')
    assert.deepEqual(rowKeys((await page('/api/v1/comms/contacts?view=all')).rows), rowKeys(people.rows),
      'the older name of the view still answers People')

    // A search goes to the CRM as the viewer's query; the channels' strings are not searched.
    const found = await page('/api/v1/comms/contacts?view=people&q=%20marek%20')
    assert.deepEqual(rowKeys(found.rows), ['record:r2'])
    assert.deepEqual(crm.calls.filter((call) => call.method === 'list').at(-1)?.args, { query: 'marek', limit: 25 })
    assert.deepEqual((await page('/api/v1/comms/contacts?q=petr')).rows, [])

    // The provider's cursor is passed through as it came.
    const list = crm.provider.list
    crm.provider.list = async (input) => ({ ...await list(input), nextCursor: input.cursor ? null : 'after-r3' })
    const first = await page('/api/v1/comms/contacts?limit=3')
    assert.equal(first.meta.nextCursor, 'after-r3'); assert.equal(first.meta.hasMore, true)
    await page('/api/v1/comms/contacts?limit=3&cursor=after-r3')
    assert.deepEqual(crm.calls.filter((call) => call.method === 'list').at(-1)?.args, { cursor: 'after-r3', limit: 3 })
    crm.provider.list = list

    // A lifecycle stage narrows the same join.
    const stage = await page(`/api/v1/comms/contacts?teamId=${seed.teamA}&stage=lead`)
    assert.deepEqual(rowKeys(stage.rows), rowKeys(people.rows)); assert.equal(stage.meta.total, 3)

    // One account's people are the contacts it reached: the local read, narrowed.
    const reached = await page(`/api/v1/comms/contacts?endpointId=${seed.endpoints.chat.id}`)
    assert.deepEqual(rowKeys(reached.rows), [`contact:${petr.contactId}`]); assert.equal(reached.meta.total, 1)
    assert.equal((await api.get('/api/v1/comms/contacts?view=suggestions')).statusCode, 400)
  } finally {
    await seed.cleanup()
  }
})

dbTest('Not in your CRM yet is the contacts with no active person link, searched and counted locally', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  crm.records.set('r1', crmRecord('deepcrm', 'r1', { displayName: 'Jana Nováková' }))
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'deepcrm')
    const jana = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana N." <jana@example.cz>' })
    const petr = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000009', profileName: 'Adam Svoboda' })
    const ola = await seed.hear(seed.endpoints.brandOne, {
      provider: 'instagram', igsid: '1784-ola', username: 'ola.k', profileName: 'Ola Kowalska',
    })
    const link = await seed.link(jana.contactId, authority.id, 'r1')
    await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'elsewhere@sales.cz' })
    const unlinked = async (query = '') => {
      const response = await api.get(`/api/v1/comms/contacts?view=unlinked${query}`)
      assert.equal(response.statusCode, 200, response.body)
      return CommsContactListResponseSchema.parse(response.json().data)
    }
    const counts = async () => CommsContactCountsSchema.parse((await api.get('/api/v1/comms/contacts/counts')).json().data)

    const newest = await unlinked()
    assert.deepEqual(rowKeys(newest.rows), [`contact:${ola.contactId}`, `contact:${petr.contactId}`], 'newest seen first')
    assert.equal(newest.meta.total, 2)
    assert.deepEqual(rowKeys((await unlinked('&sort=name')).rows), [`contact:${petr.contactId}`, `contact:${ola.contactId}`])
    assert.deepEqual(rowKeys((await unlinked('&q=svoboda')).rows), [`contact:${petr.contactId}`], 'a search is local')
    const paged = await unlinked('&limit=1')
    assert.equal(paged.meta.hasMore, true)
    assert.deepEqual(rowKeys((await unlinked(`&limit=1&cursor=${paged.meta.nextCursor}`)).rows), [`contact:${petr.contactId}`])
    assert.equal(crm.calls.filter((call) => call.method === 'list').length, 0, 'the CRM is not asked')
    assert.deepEqual(await counts(), { all: 3, unlinked: 2, suggestions: 0 })

    // A revoked link leaves the contact needing a decision again.
    await prisma.commsContactRecordLink.update({ where: { id: link.id }, data: { revokedAt: new Date() } })
    assert.equal((await unlinked()).meta.total, 3)
    assert.equal((await counts()).unlinked, 3)

    // A stage and a list belong to CRM records, which these contacts are not.
    assert.equal((await api.get(`/api/v1/comms/contacts?view=unlinked&teamId=${seed.teamA}&stage=lead`)).statusCode, 400)
    assert.equal((await api.get(`/api/v1/comms/contacts?view=unlinked&listId=${link.id}`)).statusCode, 400)
  } finally {
    await seed.cleanup()
  }
})

dbTest('without a CRM, People is the team’s contacts and nobody waits for one', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const jana = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana N." <jana@example.cz>' })
    const petr = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000009', profileName: 'Petr Svoboda' })
    const people = CommsContactListResponseSchema.parse((await api.get('/api/v1/comms/contacts?view=people')).json().data)
    assert.deepEqual(rowKeys(people.rows), [`contact:${petr.contactId}`, `contact:${jana.contactId}`])
    assert.equal(people.meta.total, 2)
    const searched = CommsContactListResponseSchema.parse((await api.get('/api/v1/comms/contacts?q=jana')).json().data)
    assert.deepEqual(rowKeys(searched.rows), [`contact:${jana.contactId}`], 'a search is local without a CRM')
    const unlinked = CommsContactListResponseSchema.parse((await api.get('/api/v1/comms/contacts?view=unlinked')).json().data)
    assert.deepEqual(unlinked, { rows: [], meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 } })
    assert.deepEqual(CommsContactCountsSchema.parse((await api.get('/api/v1/comms/contacts/counts')).json().data),
      { all: 2, unlinked: 0, suggestions: 0 })
  } finally {
    await seed.cleanup()
  }
})
