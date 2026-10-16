import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_CONTACT_JUDGE_TOPIC,
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactCountsSchema,
  CommsContactDetailSchema,
  CommsContactSuggestionListResponseSchema,
  type CommsContactEvidence,
} from '@nessie/schemas'
import {
  CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE,
  contactNameContentHash,
  evaluateLocalContactEvidence,
  upsertContactSuggestion,
} from '@nessie/team-admin'

import { contactsApp, crmRecord, seedContacts, stubCrm, UOA_IDENTITY } from './comms-contacts-fixture.js'

/**
 * Merge and link suggestions (docs/plans/2026-09-28-comms/contact-identities/
 * delivery.md §4, cases 3, 4, 6 and the viewer half of 27).
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

// Red first (case 3): with the upsert writing `status = 'open'` on a hit, the
// re-evaluation below reopens the dismissed row and this test fails.
dbTest('a dismissed claim stays dismissed however often its evidence recurs', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const a = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana Nováková" <jana@example.cz>' })
    const b = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000001', profileName: 'Jana Nováková' })
    await evaluateLocalContactEvidence(prisma, b.id)
    const [row] = await prisma.commsContactSuggestion.findMany({ where: { teamId: seed.teamA } })
    assert.equal(row?.status, 'open')

    api.as(seed.responder.id)
    const refused = await api.send('POST', `/api/comms/contact-suggestions/${row!.id}/dismiss`, { dismiss: true })
    assert.equal(refused.statusCode, 403, 'a responder may not answer for the manager')
    assert.equal(refused.json().error.code, 'CONTACT_FORBIDDEN')
    assert.ok(refused.json().error.details.endpoints.length > 0,
      'the HTTP refusal names the endpoints whose manager grant is missing')
    api.as(seed.manager.id)
    const dismissed = await api.send('POST', `/api/comms/contact-suggestions/${row!.id}/dismiss`, { dismiss: true })
    assert.equal(dismissed.statusCode, 200, dismissed.body)
    assert.equal(dismissed.json().data.status, 'dismissed')
    assert.equal(await prisma.commsActivity.count({
      where: { kind: 'suggestion_dismissed', contactId: { in: [a.contactId, b.contactId] } },
    }), 2, 'the answer is on both contacts’ history')

    const before = await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: row!.id } })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await evaluateLocalContactEvidence(prisma, a.id)
    await evaluateLocalContactEvidence(prisma, b.id)
    const after = await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: row!.id } })
    assert.equal(after.status, 'dismissed', 'the recurring evidence did not reopen it')
    assert.ok(after.lastEvaluatedAt > before.lastEvaluatedAt, 'the evidence was evaluated again')

    const open = CommsContactSuggestionListResponseSchema.parse((await api.get('/api/comms/contact-suggestions')).json().data)
    assert.equal(open.total, 0)
    const listed = CommsContactSuggestionListResponseSchema.parse(
      (await api.get('/api/comms/contact-suggestions?status=dismissed')).json().data)
    assert.deepEqual(listed.rows.map((view) => view.id), [row!.id])

    const reopened = await api.send('POST', `/api/comms/contact-suggestions/${row!.id}/reopen`, { reopen: true })
    assert.equal(reopened.statusCode, 200, reopened.body)
    assert.equal(reopened.json().data.status, 'open', 'reopening is a person’s act, and the only way back')
  } finally {
    await seed.cleanup()
  }
})

dbTest('CRM evidence: a record linked to one contact makes one merge claim with the other, never a link claim', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const a = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Jana Nováková" <jana@example.cz>' })
    const b = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777123456', profileName: 'Jana Novakova' })
    assert.equal(await evaluateLocalContactEvidence(prisma, b.id), 0, 'the names differ: no structural claim')
    crm.records.set('hs-1', crmRecord('hubspot', 'hs-1', {
      displayName: 'Jana Nováková', emails: ['jana@example.cz'], phones: ['+420777123456'],
    }))
    await seed.link(a.contactId, authority.id, 'hs-1')

    assert.equal((await api.get(`/api/comms/contacts/${a.contactId}`)).statusCode, 200)
    const detail = await api.get(`/api/comms/contacts/${b.contactId}`)
    assert.equal(detail.statusCode, 200, detail.body)
    const rows = await prisma.commsContactSuggestion.findMany({ where: { teamId: seed.teamA } })
    assert.equal(rows.length, 1, 'exactly one claim')
    assert.equal(rows[0]!.kind, 'merge')
    assert.deepEqual(rows[0]!.evidence as CommsContactEvidence[], [{
      kind: 'crm_phone', identityId: b.id, authorityId: authority.id, providerRecordId: 'hs-1',
    }])
    const parsed = CommsContactDetailSchema.parse(detail.json().data)
    assert.ok(parsed.status === 'ready')
    assert.equal(parsed.contact.suggestions.length, 1)
    const view = parsed.contact.suggestions[0]!
    const linkedSide = view.contact.id === a.contactId ? view.contact : view.other
    assert.equal(linkedSide?.label, 'Jana Nováková', 'the linked side is named by its record')
    assert.equal(view.canAct, true)
  } finally {
    await seed.cleanup()
  }
})

dbTest('a link claim whose record the viewer cannot read is neither listed nor counted', async () => {
  const seed = await seedContacts(prisma)
  try {
    const authority = await seed.authority(seed.teamA, 'deepcrm')
    const a = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'lead@example.cz' })
    await upsertContactSuggestion(prisma, {
      kind: 'link', organizationId: seed.organizationId, teamId: seed.teamA, contactId: a.contactId,
      authorityId: authority.id, recordType: 'person', providerRecordId: 'dc-1',
      evidence: [{ kind: 'crm_email', identityId: a.id, authorityId: authority.id, providerRecordId: 'dc-1' }],
    })
    const hidden = stubCrm()
    hidden.records.set('dc-1', crmRecord('deepcrm', 'dc-1', { displayName: 'Lead', emails: ['lead@example.cz'] }))
    hidden.hidden.add('dc-1')
    const withheld = contactsApp(prisma, seed, hidden)
    const list = CommsContactSuggestionListResponseSchema.parse((await withheld.get('/api/comms/contact-suggestions')).json().data)
    assert.deepEqual(list.rows, [])
    assert.equal(list.total, 0)
    const counts = CommsContactCountsSchema.parse((await withheld.get('/api/comms/contacts/counts')).json().data)
    assert.equal(counts.suggestions, 0)
    assert.equal(counts.all, 1)

    // The same claim, for a viewer the CRM shows the record to.
    const shown = stubCrm()
    shown.records.set('dc-1', crmRecord('deepcrm', 'dc-1', { displayName: 'Lead', emails: ['lead@example.cz'] }))
    const readable = contactsApp(prisma, seed, shown)
    const visible = CommsContactSuggestionListResponseSchema.parse((await readable.get('/api/comms/contact-suggestions')).json().data)
    assert.equal(visible.total, 1)
    assert.equal(visible.rows[0]!.record?.displayName, 'Lead')
    assert.equal(CommsContactCountsSchema.parse((await readable.get('/api/comms/contacts/counts')).json().data).suggestions, 1)
  } finally {
    await seed.cleanup()
  }
})

dbTest('a viewer’s read asks the judge again under the viewer’s origin', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    // A sweep claimed this name without an origin and a signing deployment skipped it.
    const skipped = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Honza Novák" <honza@example.cz>' })
    await prisma.commsContactNameEmbedding.update({
      where: { identityId: skipped.id },
      data: { status: 'skipped', lastError: CONTACT_NAME_EMBED_IDENTITY_UNAVAILABLE },
    })
    // This one is indexed, but its shortlist was never walked.
    const indexed = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000009', profileName: 'Jan Novák' })
    await prisma.commsContactNameEmbedding.update({
      where: { identityId: indexed.id },
      data: { status: 'indexed', contentHash: contactNameContentHash('Jan Novák') },
    })
    api.as(seed.manager.id, UOA_IDENTITY)
    assert.equal((await api.get(`/api/comms/contacts/${skipped.contactId}`)).statusCode, 200)
    assert.equal((await api.get(`/api/comms/contacts/${indexed.contactId}`)).statusCode, 200)

    const jobs = await prisma.$queryRaw<Array<{ topic: string; payload: Record<string, unknown>; key: string }>>(Prisma.sql`
      SELECT topic, payload, idempotency_key AS key FROM queue_jobs
      WHERE payload->>'organizationId' = ${seed.organizationId} AND payload ? 'origin'
    `)
    const embed = jobs.find((job) => job.topic === COMMS_CONTACT_NAME_EMBED_TOPIC)
    const judge = jobs.find((job) => job.topic === COMMS_CONTACT_JUDGE_TOPIC)
    assert.equal(embed?.payload.identityId, skipped.id, 'the skipped name is claimed again')
    assert.deepEqual(embed?.payload.origin, { userId: seed.manager.id, uoaIdentity: UOA_IDENTITY })
    assert.ok(embed?.key.endsWith(`:u:${seed.manager.id}`), 'under a key of its own, not the sweep’s')
    assert.equal(judge?.payload.identityId, indexed.id, 'the indexed name goes straight to the judge')
    assert.deepEqual(judge?.payload.origin, { userId: seed.manager.id, uoaIdentity: UOA_IDENTITY })
    assert.equal((await prisma.commsContactNameEmbedding.findUniqueOrThrow({
      where: { identityId: skipped.id },
    })).status, 'pending')
  } finally {
    await seed.cleanup()
  }
})
