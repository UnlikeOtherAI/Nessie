import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  CommsContactDetailSchema,
  CommsContactUnmergeResultSchema,
  CommsConversationListResponseSchema,
} from '@nessie/schemas'
import { evaluateLocalContactEvidence } from '@nessie/team-admin'

import { contactsApp, crmRecord, seedContacts, stubCrm, type ContactsSeed } from './comms-contacts-fixture.js'

/**
 * Merge, unmerge and split (docs/plans/2026-09-28-comms/contact-identities/
 * delivery.md §4, cases 7-12 and 14). The stub CRM stands in for HubSpot and
 * DeepCRM; which one it is follows the team's authority row.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const prisma = new PrismaClient()
test.after(async () => { await prisma.$disconnect() })

const revisions = async (survivorId: string, mergedId: string) => {
  const [survivor, merged] = await Promise.all([
    prisma.commsContact.findUniqueOrThrow({ where: { id: survivorId } }),
    prisma.commsContact.findUniqueOrThrow({ where: { id: mergedId } }),
  ])
  return { survivorRevision: survivor.revision, mergedRevision: merged.revision }
}

/** Two contacts of team A: an email one and a WhatsApp one, each with an open conversation. */
const pair = async (seed: ContactsSeed, names = ['Jana Nováková', 'Jana N.']) => ({
  s: await seed.hear(seed.endpoints.mail, { provider: 'email', from: `"${names[0]}" <jana@example.cz>` }),
  m: await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777123456', profileName: names[1]! }),
})

dbTest('a merge moves identities, redirects the merged contact, and keeps both conversations under the survivor', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const { s, m } = await pair(seed)
    const merged = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, ...await revisions(s.contactId, m.contactId),
    })
    assert.equal(merged.statusCode, 200, merged.body)
    assert.equal(merged.json().data.survivorId, s.contactId)
    assert.equal(merged.json().data.crm.state, 'not_requested')
    const moved = await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: m.id } })
    assert.equal(moved.contactId, s.contactId)
    assert.equal((await prisma.commsContact.findUniqueOrThrow({ where: { id: m.contactId } })).mergedIntoId, s.contactId)

    const redirect = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${m.contactId}`)).json().data)
    assert.deepEqual(redirect, { status: 'merged', survivorId: s.contactId })

    const inbox = CommsConversationListResponseSchema.parse(
      (await api.get(`/api/v1/comms/conversations?contact=${s.contactId}`)).json().data)
    assert.deepEqual(new Set(inbox.conversations.map((row) => row.id)), new Set([s.conversationId, m.conversationId]))
    const survivorLabel = inbox.conversations[0]!.customerLabel
    assert.ok(inbox.conversations.every((row) => row.contactId === s.contactId && row.customerSeed === s.contactId
      && row.customerLabel === survivorLabel), 'both rows wear the survivor’s name and face')
    assert.equal(await prisma.commsActivity.count({
      where: { kind: 'contact_merged', contactId: { in: [s.contactId, m.contactId] } },
    }), 2)

    const again = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, survivorRevision: 2, mergedRevision: 2,
    })
    assert.equal(again.statusCode, 409, again.body)
    assert.equal(again.json().error.code, 'CONTACT_MERGED')
    assert.equal(again.json().error.details.survivorId, s.contactId)
  } finally {
    await seed.cleanup()
  }
})

dbTest('unmerge restores the identities and the record link, dismisses the pair, and cannot run twice', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const { s, m } = await pair(seed, ['Jana Nováková', 'Jana Nováková'])
    await evaluateLocalContactEvidence(prisma, m.id)
    crm.records.set('hs-m', crmRecord('hubspot', 'hs-m', { displayName: 'Jana' }))
    const mergedLink = await seed.link(m.contactId, authority.id, 'hs-m')
    const [claim] = await prisma.commsContactSuggestion.findMany({ where: { teamId: seed.teamA } })
    const merged = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, suggestionId: claim!.id, ...await revisions(s.contactId, m.contactId),
    })
    assert.equal(merged.statusCode, 200, merged.body)
    assert.equal((await prisma.commsContactRecordLink.findUniqueOrThrow({ where: { id: mergedLink.id } })).contactId,
      s.contactId, 'the survivor had no link, so the merged contact’s moved')
    assert.equal((await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: claim!.id } })).status, 'applied')

    const unmerge = await api.send('POST', `/api/v1/comms/contact-merges/${merged.json().data.mergeId}/unmerge`, { unmerge: true })
    assert.equal(unmerge.statusCode, 200, unmerge.body)
    const result = CommsContactUnmergeResultSchema.parse(unmerge.json().data)
    assert.equal(result.restoredContactId, m.contactId)
    assert.deepEqual(result.recordLink, { status: 'restored' })
    assert.equal((await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: m.id } })).contactId, m.contactId)
    const link = await prisma.commsContactRecordLink.findUniqueOrThrow({ where: { id: mergedLink.id } })
    assert.equal(link.contactId, m.contactId)
    assert.equal(link.revokedAt, null)
    const pairRow = await prisma.commsContactSuggestion.findUniqueOrThrow({ where: { id: claim!.id } })
    assert.equal(pairRow.status, 'dismissed')
    assert.equal(pairRow.resolution, 'unmerged')
    const streams = await prisma.commsStream.findMany({
      where: { conversations: { some: { conversationId: { in: [s.conversationId, m.conversationId] } } } },
      select: { identityId: true },
    })
    assert.deepEqual(new Set(streams.map((row) => row.identityId)), new Set([s.id, m.id]), 'conversations untouched')

    const twice = await api.send('POST', `/api/v1/comms/contact-merges/${merged.json().data.mergeId}/unmerge`, { unmerge: true })
    assert.equal(twice.statusCode, 409, twice.body)
    assert.equal(twice.json().error.code, 'MERGE_ALREADY_UNMERGED')
  } finally {
    await seed.cleanup()
  }
})

dbTest('HubSpot write-through is a choice: required when records differ, one irreversible call, none when declined', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'hubspot')
    const { s, m } = await pair(seed)
    crm.records.set('hs-s', crmRecord('hubspot', 'hs-s', { displayName: 'Jana S' }))
    crm.records.set('hs-m', crmRecord('hubspot', 'hs-m', { displayName: 'Jana M' }))
    await seed.link(s.contactId, authority.id, 'hs-s')
    const mergedLink = await seed.link(m.contactId, authority.id, 'hs-m')

    const unchosen = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, ...await revisions(s.contactId, m.contactId),
    })
    assert.equal(unchosen.statusCode, 400, unchosen.body)
    assert.equal(unchosen.json().error.code, 'CRM_CHOICE_REQUIRED')

    crm.merge = { state: 'done', ref: 'hs-s' }
    const merged = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, crm: { keepRecordOf: 'survivor', mergeRecords: true },
      ...await revisions(s.contactId, m.contactId),
    })
    assert.equal(merged.statusCode, 200, merged.body)
    assert.equal(merged.json().data.crm.state, 'done')
    assert.deepEqual(crm.calls.filter((call) => call.method === 'mergeRecords').map((call) => call.args), [{
      survivorId: 'hs-s', mergedId: 'hs-m', reason: 'Merged from Nessie Clients contacts',
    }])
    const superseded = await prisma.commsContactRecordLink.findUniqueOrThrow({ where: { id: mergedLink.id } })
    assert.equal(superseded.revokedReason, 'merge_superseded')

    const unmerge = await api.send('POST', `/api/v1/comms/contact-merges/${merged.json().data.mergeId}/unmerge`, { unmerge: true })
    assert.equal(unmerge.statusCode, 200, unmerge.body)
    assert.deepEqual(unmerge.json().data.recordLink, { status: 'not_restored', reason: 'hubspot_merged' },
      'the restored contact returns without a link, and the answer says why')
    assert.equal(await prisma.commsContactRecordLink.count({ where: { contactId: m.contactId, revokedAt: null } }), 0)
    assert.equal(crm.calls.filter((call) => call.method === 'unmergeRecords').length, 0, 'HubSpot has no unmerge')

    // Declined: the survivor keeps its record locally and HubSpot is not asked.
    const declined = await seed.hear(seed.endpoints.brandOne, {
      provider: 'instagram', igsid: '1784-x', username: 'jana', profileName: 'Jana',
    })
    const declinedLink = await seed.link(declined.contactId, authority.id, 'hs-m')
    const calls = crm.calls.length
    const kept = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: declined.contactId, crm: { keepRecordOf: 'survivor', mergeRecords: false },
      ...await revisions(s.contactId, declined.contactId),
    })
    assert.equal(kept.statusCode, 200, kept.body)
    assert.equal(kept.json().data.crm.state, 'not_requested')
    assert.equal(crm.calls.slice(calls).filter((call) => call.method === 'mergeRecords').length, 0)
    assert.equal((await prisma.commsContactRecordLink.findUniqueOrThrow({ where: { id: declinedLink.id } })).revokedReason,
      'merge_superseded')
  } finally {
    await seed.cleanup()
  }
})

dbTest('a DeepCRM approval leaves the local merge standing until a retry finishes it, once', async () => {
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const api = contactsApp(prisma, seed, crm)
  try {
    const authority = await seed.authority(seed.teamA, 'deepcrm')
    const { s, m } = await pair(seed)
    crm.records.set('dc-s', crmRecord('deepcrm', 'dc-s', { displayName: 'Jana S' }))
    crm.records.set('dc-m', crmRecord('deepcrm', 'dc-m', { displayName: 'Jana M' }))
    await seed.link(s.contactId, authority.id, 'dc-s')
    await seed.link(m.contactId, authority.id, 'dc-m')
    crm.merge = { state: 'approval_required', error: 'DeepCRM needs an approval' }
    const pending = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
      mergedContactId: m.contactId, crm: { keepRecordOf: 'survivor', mergeRecords: true },
      ...await revisions(s.contactId, m.contactId),
    })
    assert.equal(pending.statusCode, 409, pending.body)
    assert.equal(pending.json().error.code, 'CRM_APPROVAL_REQUIRED')
    const mergeId = pending.json().error.details.mergeId as string
    const row = await prisma.commsContactMerge.findUniqueOrThrow({ where: { id: mergeId } })
    assert.equal(row.crmState, 'approval_required')
    assert.equal((await prisma.commsContact.findUniqueOrThrow({ where: { id: m.contactId } })).mergedIntoId,
      s.contactId, 'the local merge stands')

    crm.merge = { state: 'done', ref: 'change-7' }
    const retried = await api.send('POST', `/api/v1/comms/contact-merges/${mergeId}/retry-crm`, { retry: true })
    assert.equal(retried.statusCode, 200, retried.body)
    assert.equal(retried.json().data.crm.state, 'done')
    assert.equal((await prisma.commsContactMerge.findUniqueOrThrow({ where: { id: mergeId } })).crmMergeRef, 'change-7')
    const calls = crm.calls.filter((call) => call.method === 'mergeRecords').length
    const again = await api.send('POST', `/api/v1/comms/contact-merges/${mergeId}/retry-crm`, { retry: true })
    assert.equal(again.json().data.crm.state, 'done')
    assert.equal(crm.calls.filter((call) => call.method === 'mergeRecords').length, calls, 'a done merge asks nothing')
  } finally {
    await seed.cleanup()
  }
})

dbTest('split refuses a contact’s only identity and otherwise makes a new contact in the same team', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const { s, m } = await pair(seed)
    const only = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/identities/${s.id}/split`, { split: true })
    assert.equal(only.statusCode, 409, only.body)
    assert.equal(only.json().error.code, 'CONTACT_LAST_IDENTITY')
    await prisma.commsContactIdentity.update({ where: { id: m.id }, data: { contactId: s.contactId } })
    const split = await api.send('POST', `/api/v1/comms/contacts/${s.contactId}/identities/${m.id}/split`, { split: true })
    assert.equal(split.statusCode, 201, split.body)
    const created = await prisma.commsContact.findUniqueOrThrow({ where: { id: split.json().data.contactId } })
    assert.equal(created.teamId, seed.teamA)
    assert.equal((await prisma.commsContactIdentity.findUniqueOrThrow({ where: { id: m.id } })).contactId, created.id)
    assert.equal(await prisma.commsActivity.count({
      where: { kind: 'identity_moved', contactId: { in: [s.contactId, created.id] } },
    }), 2)
  } finally {
    await seed.cleanup()
  }
})

dbTest('two concurrent merges of one pair: one wins, the other answers 409 CONTACT_CHANGED', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const { s, m } = await pair(seed)
    const current = await revisions(s.contactId, m.contactId)
    const [forward, backward] = await Promise.all([
      api.send('POST', `/api/v1/comms/contacts/${s.contactId}/merge`, {
        mergedContactId: m.contactId, ...current,
      }),
      api.send('POST', `/api/v1/comms/contacts/${m.contactId}/merge`, {
        mergedContactId: s.contactId,
        survivorRevision: current.mergedRevision, mergedRevision: current.survivorRevision,
      }),
    ])
    assert.deepEqual([forward.statusCode, backward.statusCode].sort(), [200, 409])
    const loser = forward.statusCode === 409 ? forward : backward
    assert.equal(loser.json().error.code, 'CONTACT_CHANGED')
    assert.equal(await prisma.commsContactMerge.count({ where: { teamId: seed.teamA } }), 1)
  } finally {
    await seed.cleanup()
  }
})

dbTest('acting needs a manager on every endpoint, and canAct says so before anyone tries', async () => {
  const seed = await seedContacts(prisma)
  const api = contactsApp(prisma, seed)
  try {
    const contact = await seed.hear(seed.endpoints.mail, { provider: 'email', from: '"Ada" <ada@example.cz>' })
    const second = await seed.hear(seed.endpoints.chat, { provider: 'whatsapp', waId: '420777000321', profileName: 'Ada' })
    await prisma.commsContactIdentity.update({ where: { id: second.id }, data: { contactId: contact.contactId } })
    // The responder manages the WhatsApp number but only responds on the mailbox.
    await prisma.commsEndpointGrant.create({ data: {
      endpointId: seed.endpoints.chat.id, userId: seed.responder.id, role: 'manager', grantedByUserId: seed.manager.id,
    } })
    api.as(seed.responder.id)
    const detail = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${contact.contactId}`)).json().data)
    assert.equal(detail.status === 'ready' && detail.contact.canAct, false)
    const refused = await api.send('POST', `/api/v1/comms/contacts/${contact.contactId}/identities/${second.id}/split`, { split: true })
    assert.equal(refused.statusCode, 403, refused.body)
    assert.equal(refused.json().error.code, 'CONTACT_FORBIDDEN')
    assert.deepEqual(refused.json().error.details.endpoints, [{ id: seed.endpoints.mail.id, label: 'Support mailbox' }])

    api.as(seed.manager.id)
    const allowed = CommsContactDetailSchema.parse((await api.get(`/api/v1/comms/contacts/${contact.contactId}`)).json().data)
    assert.equal(allowed.status === 'ready' && allowed.contact.canAct, true)
    const split = await api.send('POST', `/api/v1/comms/contacts/${contact.contactId}/identities/${second.id}/split`, { split: true })
    assert.equal(split.statusCode, 201, split.body)
  } finally {
    await seed.cleanup()
  }
})
