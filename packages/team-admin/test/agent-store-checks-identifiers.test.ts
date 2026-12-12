import assert from 'node:assert/strict'
import test from 'node:test'

import {
  foldTextForMatching,
  matchIdentifiers,
  originalSpan,
  privateIdentifierInventory,
  type PrivateIdentifierInventory,
} from '../src/index.js'
import { NO_SOURCES } from './agent-store-checks-fixtures.js'

/**
 * Verification row 10 (docs/plans/2026-10-05-agent-store/05-delivery.md): the
 * identifier inventory finds a full name, an e-mail, the tenant host and a
 * two-word project name as exact, a lone given name as possible, and neither
 * inside a longer word. Matching compares identifiers taken from structured
 * sources — case-insensitive, on NFC text, at word boundaries.
 */

const ACME = privateIdentifierInventory({
  ...NO_SOURCES,
  agentMailboxAddresses: ['desk@agents.acme.cz'],
  channelNames: ['general', 'Refund Escalations'],
  clientsAddresses: ['hello@acme-bakery.cz', '1234567890'],
  clientsBusinessNames: ['Acme Bakery'],
  connectedMailboxAddresses: ['sales@acmecorp.example'],
  members: [
    { displayName: 'Jana Nováková', email: 'Jana.Novakova@acme.cz' },
    { displayName: 'Jan van der Berg', email: 'jan@acme.cz' },
  ],
  organizationHostLabel: 'acme-group',
  organizationName: 'Acme Group s.r.o.',
  otherAgentNames: ['Ledger Bot'],
  projectNames: ['Q3 Close', 'Atlas'],
  teamNames: ['Finance'],
})

const classOf = (inventory: PrivateIdentifierInventory, text: string): string | undefined =>
  inventory.entries.find((entry) => entry.text === text)?.class

const found = (text: string, inventory: PrivateIdentifierInventory = ACME) =>
  matchIdentifiers(text, inventory).map((match) => [text.slice(match.start, match.end), match.identifier.class])

test('a full name, an e-mail, the tenant host label and a two-word project name are exact', () => {
  assert.equal(classOf(ACME, 'Jana Nováková'), 'exact')
  assert.equal(classOf(ACME, 'jana.novakova@acme.cz'), 'exact')
  assert.equal(classOf(ACME, 'acme-group'), 'exact')
  assert.equal(classOf(ACME, 'Q3 Close'), 'exact')
  assert.equal(classOf(ACME, 'Refund Escalations'), 'exact')
  assert.equal(classOf(ACME, 'Acme Group s.r.o.'), 'exact')
  assert.equal(classOf(ACME, 'desk@agents.acme.cz'), 'exact')
  assert.equal(classOf(ACME, 'sales@acmecorp.example'), 'exact')
  assert.equal(classOf(ACME, 'acmecorp.example'), 'exact', 'a connected mailbox\'s domain')
  assert.equal(classOf(ACME, 'Acme Bakery'), 'exact')
  assert.equal(classOf(ACME, 'hello@acme-bakery.cz'), 'exact')
})

test('a lone given or family name of four letters or more, a one-word place and another agent are possible', () => {
  assert.equal(classOf(ACME, 'Jana'), 'possible')
  assert.equal(classOf(ACME, 'Nováková'), 'possible')
  assert.equal(classOf(ACME, 'Berg'), 'possible')
  assert.equal(classOf(ACME, 'Jan'), undefined, 'three letters is too short to stand alone')
  assert.equal(classOf(ACME, 'van'), undefined)
  assert.equal(classOf(ACME, 'Atlas'), 'possible')
  assert.equal(classOf(ACME, 'general'), 'possible')
  assert.equal(classOf(ACME, 'Finance'), 'possible')
  assert.equal(classOf(ACME, 'Ledger Bot'), 'possible')
  assert.equal(classOf(ACME, '1234567890'), undefined, 'a Clients address that is not an address is not one')
})

test('matching finds each as words, never inside a longer word', () => {
  assert.deepEqual(found('Jana Nováková approves; ask Jana, not Janaček or Janina.'), [
    ['Jana Nováková', 'exact'],
    ['Jana', 'possible'],
  ])
  assert.deepEqual(found('The Q3 Close runs in Atlas; the Q3 Closer does not, nor Atlases.'), [
    ['Q3 Close', 'exact'],
    ['Atlas', 'possible'],
  ])
  assert.deepEqual(found('Post to acme-group.nessie.works and the acme-groupie channel.'), [['acme-group', 'exact']])
})

test('matching is case-insensitive, NFC-normalised and whitespace-tolerant, and reports the original place', () => {
  const decomposed = 'Ask JANA  NOVÁKOVÁ\ntoday.'
  const matches = matchIdentifiers(decomposed, ACME)
  assert.equal(matches.length, 1)
  const [match] = matches
  assert.equal(match?.identifier.text, 'Jana Nováková')
  assert.equal(decomposed.slice(match?.start, match?.end), 'JANA  NOVÁKOVÁ')
  assert.deepEqual(found('Mail JANA.NOVAKOVA@ACME.CZ please.'), [['JANA.NOVAKOVA@ACME.CZ', 'exact']])
  assert.deepEqual(found('Straße'), [])
})

test('an e-mail\'s domain inside an address and the organisation\'s legal form are found whole', () => {
  assert.deepEqual(found('Write to team@acmecorp.example.'), [['acmecorp.example', 'exact']])
  assert.deepEqual(found('Invoices go to Acme Group s.r.o. in Brno.'), [['Acme Group s.r.o.', 'exact']])
})

test('an identifier too short to be one is not in the inventory', () => {
  const tiny = privateIdentifierInventory({ ...NO_SOURCES, organizationName: 'AI', teamNames: ['X'] })
  assert.deepEqual(tiny.entries, [])
})

test('the cap keeps every exact identifier before any possible one, and says what it left out', () => {
  const inventory = privateIdentifierInventory({
    ...NO_SOURCES,
    members: [
      { displayName: 'Alena Dvořáková', email: 'alena@example.test' },
      { displayName: 'Petra Svobodová', email: 'petra@example.test' },
    ],
  }, 4)
  assert.equal(inventory.capped, true)
  assert.equal(inventory.omitted, 4)
  assert.deepEqual(inventory.entries.map((entry) => entry.class), ['exact', 'exact', 'exact', 'exact'])
  const uncapped = privateIdentifierInventory(NO_SOURCES)
  assert.equal(uncapped.capped, false)
  assert.equal(uncapped.omitted, 0)
})

test('an identifier both exact and possible is exact', () => {
  const inventory = privateIdentifierInventory({ ...NO_SOURCES, otherAgentNames: ['Atlas'], projectNames: ['Atlas Two'], teamNames: ['Atlas'] })
  assert.equal(inventory.entries.filter((entry) => entry.folded === 'atlas').length, 1)
  const both = privateIdentifierInventory({ ...NO_SOURCES, clientsBusinessNames: ['Atlas'], otherAgentNames: ['Atlas'] })
  assert.equal(classOf(both, 'Atlas'), 'exact')
})

test('folding keeps the way back to every original code unit', () => {
  const text = 'Á  b​c\u{1F600}ẞ'
  const folded = foldTextForMatching(text)
  assert.equal(folded.text, 'á bc\u{1F600}ss')
  const ss = folded.text.indexOf('ss')
  assert.deepEqual(originalSpan(folded, ss, ss + 2), { end: text.length, start: text.length - 1 })
  const accent = folded.text.indexOf('á')
  assert.deepEqual(originalSpan(folded, accent, accent + 1), { end: 2, start: 0 })
})
