import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactListResponseSchema,
  type CommsContactEvidence,
} from '@nessie/schemas'
import {
  contactNameContentHash,
  evaluateLocalContactEvidence,
  syncCommsMailboxEndpoint,
  type listConnectedMailThreads,
  type readConnectedMailConversation,
} from '@nessie/team-admin'

import { contactsApp, seedContacts, UOA_IDENTITY } from './comms-contacts-fixture.js'
import { enableCommsMonitor, withFixture } from './comms-fixture.js'

/**
 * Channel identities and the contacts that group them
 * (docs/plans/2026-09-28-comms/contact-identities/delivery.md §4, cases 1, 2,
 * 5, 22 and the intake half of 23).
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

    const listed = await api.get('/api/comms/contacts')
    assert.equal(listed.statusCode, 200, listed.body)
    const rows = CommsContactListResponseSchema.parse(listed.json().data).rows
    assert.deepEqual(rows.map((row) => row.kind === 'contact' && row.id), [a.contactId])
    assert.equal((await api.get(`/api/comms/contacts?teamId=${seed.teamB}`)).statusCode, 404)
    assert.equal((await api.get(`/api/comms/contacts/${b.contactId}`)).statusCode, 404)

    const contact = await prisma.commsContact.findUniqueOrThrow({ where: { id: a.contactId } })
    const other = await prisma.commsContact.findUniqueOrThrow({ where: { id: b.contactId } })
    const merge = await api.send('POST', `/api/comms/contacts/${a.contactId}/merge`, {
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
