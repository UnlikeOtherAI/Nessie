import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsContactRecordLink } from '@nessie/schemas'

import {
  contactHomePath,
  personPath,
  personReach,
  sectionSearch,
} from '../src/components/features/comms/contacts/contact-presentation.js'
import { surfaceParent } from '../src/navigation/surface-lookup.js'

// docs/plans/2026-10-16-clients-people-list.md §2–4: one page about a person,
// and every doorway that opens "the customer" lands on it once a record is
// linked, else on the contact's own page.

const TEAM = '00000000-0000-4000-8000-0000000000aa'
const CONTACT = '00000000-0000-4000-8000-0000000000c1'
const NOW = '2026-10-16T09:00:00.000Z'
const key = { provider: 'hubspot' as const, orgId: 'portal', teamId: 'portal-team', recordId: 'rec 7' }

const ready: CommsContactRecordLink = {
  status: 'ready', id: '00000000-0000-4000-8000-0000000000d1', key,
  record: { key, displayName: 'Casey Morgan', fetchedAt: NOW, emails: [], phones: [] },
  source: 'manual', linkedAt: NOW, linkedBy: null,
}

test('a contact linked to a person opens the person page in its own team', () => {
  const contact = { id: CONTACT, teamId: TEAM, recordLink: ready }
  assert.equal(personPath(contact), `/comms/customers/hubspot/${TEAM}/rec%207`)
  assert.equal(contactHomePath(contact), `/comms/customers/hubspot/${TEAM}/rec%207`)
})

test('a contact not in the CRM, or whose person the reader cannot open, keeps its own page', () => {
  assert.equal(personPath({ teamId: TEAM, recordLink: null }), null)
  assert.equal(contactHomePath({ id: CONTACT, teamId: TEAM, recordLink: null }), `/comms/customers/${CONTACT}`)
  const restricted: CommsContactRecordLink = { status: 'restricted', id: ready.id, key }
  assert.equal(contactHomePath({ id: CONTACT, teamId: TEAM, recordLink: restricted }), `/comms/customers/${CONTACT}`)
  const unavailable: CommsContactRecordLink = { status: 'unavailable', id: ready.id, key, reason: 'UNAVAILABLE' }
  assert.equal(personPath({ teamId: TEAM, recordLink: unavailable }), null)
})

test('a forward keeps the section the reader was on and nothing else', () => {
  assert.equal(sectionSearch('?section=history&review=with:x&link=1'), '?section=history')
  assert.equal(sectionSearch('?link=1'), '')
})

test('a person has reached us through the accounts their linked addresses wrote through', () => {
  const support = { id: '00000000-0000-4000-8000-0000000000e1', label: 'Support' }
  const sales = { id: '00000000-0000-4000-8000-0000000000e2', label: 'Sales' }
  assert.deepEqual(personReach([
    { endpoints: [support], lastSeenAt: '2026-10-14T09:00:00.000Z' },
    { endpoints: [support, sales], lastSeenAt: NOW },
  ]), { channels: 2, lastSeenAt: NOW })
  assert.deepEqual(personReach([]), { channels: 0, lastSeenAt: null })
})

test('the person page and an unlinked contact go back to People', () => {
  assert.deepEqual(surfaceParent(`/comms/customers/hubspot/${TEAM}/rec-7`),
    { label: 'Back to People', pathname: '/comms/customers' })
  assert.deepEqual(surfaceParent(`/comms/customers/${CONTACT}`),
    { label: 'Back to People', pathname: '/comms/customers' })
})
