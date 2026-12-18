import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'
import type { CommsContactSuggestion, CommsContactSummary } from '@nessie/schemas'

import {
  channelKey, evidenceChips, standingEndpoint, survivorPath,
} from '../src/components/features/comms/contacts/contact-presentation.js'
import { SuggestionRow } from '../src/components/features/comms/contacts/SuggestionRow.js'
import { customerAvatarFace } from '../src/components/features/comms/customer-avatar.js'
import { CustomerIdentityTile } from '../src/components/features/comms/CustomerIdentityTile.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

// docs/plans/2026-09-28-comms/contact-identities/surfaces.md §4 and delivery.md
// §4 cases 16, 18 and 29: one suggestion row, its evidence in ranking order,
// the standing a disabled answer names, and a contact's face across a merge.

const TEAM = '00000000-0000-4000-8000-0000000000aa'
const WHATSAPP = '00000000-0000-4000-8000-0000000000e1'
const INSTAGRAM = '00000000-0000-4000-8000-0000000000e2'
const NOW = '2026-09-28T09:00:00.000Z'

const contact = (id: string, label: string, channel: CommsContactSummary['channels'][number]): CommsContactSummary => ({
  id, teamId: TEAM, label, seed: id, providers: [channel.provider], channels: [channel], identityCount: 1,
  recordLink: null, lifecycle: null, email: null, phone: null, openConversations: 1, hasOpenSuggestion: true,
  lastSeenAt: NOW,
})

const jana = contact('00000000-0000-4000-8000-000000000001', 'Jana Nováková', {
  provider: 'whatsapp', senderKey: '+420601000111', handle: null,
  endpoints: [{ id: WHATSAPP, label: 'Support WhatsApp' }],
})
const janaInstagram = contact('00000000-0000-4000-8000-000000000002', 'Jana Novakova', {
  provider: 'instagram', senderKey: '17841400000000001', handle: 'jana.novakova',
  endpoints: [{ id: INSTAGRAM, label: 'Northwind Instagram' }],
})

const REASON = 'The same first and last name, one written without diacritics.'

const suggestion = (overrides: Partial<CommsContactSuggestion> = {}): CommsContactSuggestion => ({
  id: '00000000-0000-4000-8000-0000000000f1', kind: 'merge', status: 'open', teamId: TEAM,
  contact: jana, other: janaInstagram, record: null,
  // Stored out of order on purpose: the row ranks them itself.
  evidence: [
    { kind: 'model_judgement', judgementId: '00000000-0000-4000-8000-0000000000d1', model: 'utility-small', reason: REASON },
    { kind: 'exact_name', identityIds: ['00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2'] },
    { kind: 'crm_phone', identityId: '00000000-0000-4000-8000-0000000000c1', authorityId: '00000000-0000-4000-8000-0000000000b1', providerRecordId: '501' },
  ],
  canAct: true, firstSeenAt: NOW, lastEvaluatedAt: NOW, resolution: null, resolvedAt: null,
  ...overrides,
})

const render = (row: CommsContactSuggestion, manages: (id: string) => boolean = () => true, from?: string) =>
  renderToStaticMarkup(createElement(I18nextProvider, { i18n },
    createElement(MemoryRouter, {}, createElement(SuggestionRow, {
      from, manages, onDismiss: () => undefined, onReview: () => undefined, suggestion: row,
    }))))

test('a suggestion row names both sides, each with its newest identity and account', () => {
  const html = render(suggestion())
  assert.match(html, /role="group"/)
  assert.match(html, /aria-label="Merge suggestion: Jana Nováková and Jana Novakova"/)
  assert.match(html, /href="\/comms\/customers\/00000000-0000-4000-8000-000000000001"[^>]*>Jana Nováková</)
  assert.match(html, /href="\/comms\/customers\/00000000-0000-4000-8000-000000000002"[^>]*>Jana Novakova</)
  assert.match(html, /\+420601000111 via Support WhatsApp/)
  assert.match(html, /@jana\.novakova via Northwind Instagram/, 'an Instagram identity is shown by its username')
  assert.match(html, /aria-label="Dismiss suggestion: Jana Nováková and Jana Novakova"/)
})

test('evidence chips follow the closed list\'s ranking, exact equality before the judgement', () => {
  const html = render(suggestion())
  const order = ['Same phone', 'Same name', 'Looks like the same person'].map((label) => html.indexOf(`>${label}<`))
  assert.ok(order.every((index) => index >= 0), `every chip is drawn: ${order.join(', ')}`)
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  assert.deepEqual(evidenceChips(suggestion().evidence).map((chip) => chip.kind), ['crm_phone', 'exact_name', 'model_judgement'])
})

test('the judgement chip carries the model\'s reason as its title', () => {
  const html = render(suggestion())
  const chip = /<span[^>]*title="([^"]*)"[^>]*>Looks like the same person<\/span>/.exec(html)
  assert.ok(chip, 'the model chip is titled')
  assert.equal(chip[1], REASON)
  assert.doesNotMatch(html, /<span[^>]*title="[^"]*"[^>]*>Same name<\/span>/, 'equality needs no reason')
})

test('without the standing to act, both answers stay on screen, disabled, naming the account needed', () => {
  const html = render(suggestion({ canAct: false }), (id) => id === INSTAGRAM)
  const standing = 'Only a manager of Support WhatsApp can merge contacts'
  assert.match(html, new RegExp(`<button[^>]*disabled=""[^>]*title="${standing}"[^>]*>Merge</button>`))
  assert.match(html, new RegExp(`<button aria-label="Dismiss suggestion: [^"]*"[^>]*disabled=""[^>]*title="${standing}"`))
  assert.equal(standingEndpoint([jana, janaInstagram], (id) => id === WHATSAPP), 'Northwind Instagram')
  assert.equal(standingEndpoint([jana, janaInstagram], () => true), null)
})

test('with the standing, Merge is live and says nothing about standing', () => {
  const html = render(suggestion())
  assert.match(html,
    /<button class="admin-button admin-button-primary admin-button-compact" type="button">Merge<\/button>/)
})

test('on the contact\'s own page the row is the one-line notice naming only the other side', () => {
  const html = render(suggestion(), () => true, janaInstagram.id)
  assert.match(html, /This may be the same person as Jana Nováková/)
  assert.match(html, />Review</)
  assert.match(html, />Not the same</)
  assert.doesNotMatch(html, /Dismiss suggestion/)
})

test('a link suggestion names the record and the value it matched', () => {
  const html = render(suggestion({
    kind: 'link', other: null,
    evidence: [{ kind: 'crm_phone', identityId: '00000000-0000-4000-8000-0000000000c1',
      authorityId: '00000000-0000-4000-8000-0000000000b1', providerRecordId: '501' }],
    record: {
      key: { provider: 'hubspot', orgId: 'portal-1', teamId: TEAM, recordId: '501' },
      displayName: 'Jana Nováková (HubSpot)', fetchedAt: NOW, emails: ['jana@example.test'], phones: ['+420601000111'],
    },
  }))
  assert.match(html, /aria-label="Link suggestion: Jana Nováková and Jana Nováková \(HubSpot\)"/)
  assert.match(html, /HubSpot record · \+420601000111/)
  assert.match(html, />Link</)
})

test('a contact wears one face, before and after another is merged into it', () => {
  // The seed is the contact id (dashboard.md §6), and a merge keeps the
  // survivor's id, so nothing about the face can change.
  const before = renderToStaticMarkup(createElement(CustomerIdentityTile, { name: jana.label, seed: jana.seed }))
  const survivor = { ...jana, label: 'Jana Nováková', channels: [...jana.channels, ...janaInstagram.channels] }
  const after = renderToStaticMarkup(createElement(CustomerIdentityTile, { name: survivor.label, seed: survivor.seed }))
  assert.equal(after, before)
  assert.deepEqual(customerAvatarFace(survivor.seed), customerAvatarFace(jana.id))
})

test('a merged contact\'s address replaces itself with the survivor\'s, keeping only its section', () => {
  assert.equal(survivorPath(jana.id, '?section=history&review=choose&link=1'),
    `/comms/customers/${jana.id}?section=history`)
  assert.equal(survivorPath(jana.id, ''), `/comms/customers/${jana.id}`)
})

test('addresses read as people know them: Instagram usernames, Nessie customers\' emails, else the key', () => {
  assert.equal(channelKey({ provider: 'instagram', handle: 'harbour.books', senderKey: '178414' }), '@harbour.books')
  assert.equal(channelKey({ provider: 'nessie', handle: 'jana@harbour.example', senderKey: 'uoa-subject-1' }),
    'jana@harbour.example')
  assert.equal(channelKey({ provider: 'nessie', handle: null, senderKey: 'user:7' }), 'user:7')
  assert.equal(channelKey({ provider: 'email', handle: 'x', senderKey: 'casey@acme.example' }), 'casey@acme.example')
})
