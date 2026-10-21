import assert from 'node:assert/strict'
import test from 'node:test'

import type { NewsletterConsent } from '@nessie/schemas'

import { crmRecord } from './comms-contacts-fixture.js'
import { newsletterWorld, type NewsletterWorld } from './newsletter-fixture.js'

/**
 * Who a campaign reaches by the people's marketing consent
 * (docs/standards/contact-forms.md → "A list that requires consent";
 * docs/standards/newsletter.md → "The people are the CRM's"): on a contact
 * form's list only people who confirmed marketing, the rest counted as not
 * confirmed; on every other list everybody but who declined, as before.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

const people = (f: NewsletterWorld) => {
  const person = (recordId: string, displayName: string, consent?: NewsletterConsent) => {
    const record = crmRecord('deepcrm', recordId, { displayName, emails: [`${recordId}@example.test`] })
    f.crm.records.set(recordId, consent ? { ...record, marketingConsent: consent } : record)
  }
  person('c1', 'Confirmed', { at: '2026-10-16T10:00:00.000Z', source: 'contact_form', state: 'confirmed' })
  person('c2', 'Never confirmed', { at: null, source: null, state: 'not_confirmed' })
  person('c3', 'Declined', { at: '2026-10-16T10:00:00.000Z', source: 'unsubscribe', state: 'declined' })
  // The CRM could not say: not a confirmation.
  person('c4', 'Unknown')
  return ['c1', 'c2', 'c3', 'c4']
}

const recipients = async (f: NewsletterWorld, campaignId: string) =>
  (await f.prisma.newsletterRecipient.findMany({ where: { campaignId }, orderBy: { email: 'asc' } }))
    .map((row) => row.providerRecordId)

dbTest('a list that requires consent reaches only people who confirmed it, and counts the rest', async (t) => {
  const f = await newsletterWorld(t)
  const members = people(f)
  const list = await f.list('Contact us', members)
  await f.prisma.commsContactList.update({ where: { id: list.id }, data: { consentRequired: true } })
  const sender = await f.mailbox('News')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  const ready = (await f.audience(draft.id)).at(-1)
  assert.equal(ready?.state, 'ready')
  assert.equal(ready?.recipients, 1)
  assert.deepEqual(ready?.skipped, {
    bounced: 0, declined: 1, duplicate: 0, noEmail: 0, notConfirmed: 2, unreadable: 0, unsubscribed: 0,
  })
  assert.deepEqual(await recipients(f, draft.id), ['c1'])
})

dbTest('any other list reaches everybody who has not declined, as before', async (t) => {
  const f = await newsletterWorld(t)
  const members = people(f)
  const list = await f.list('Regulars', members)
  const sender = await f.mailbox('News')
  const draft = await f.draft({ listId: list.id, senderId: sender.id })
  const ready = (await f.audience(draft.id)).at(-1)
  assert.equal(ready?.recipients, 3)
  assert.deepEqual(ready?.skipped, {
    bounced: 0, declined: 1, duplicate: 0, noEmail: 0, notConfirmed: 0, unreadable: 0, unsubscribed: 0,
  })
  assert.deepEqual(await recipients(f, draft.id), ['c1', 'c2', 'c4'])
})
