import assert from 'node:assert/strict'
import test from 'node:test'

import { emailSenderLabel } from '../src/comms-contact-identity.js'
import { contactNameContentHash, contactNameKey, foldContactName } from '../src/comms-contact-names.js'

/**
 * The one fold that decides exact name equality
 * (docs/plans/2026-09-28-comms/contact-identities/suggestions.md §1.1).
 * Everything short of equality belongs to the model, never to a second rule.
 */

test('the fold equates case, whitespace, normal form and ß, and keeps every diacritic', () => {
  const equal: Array<[string, string]> = [
    ['Jana Nováková', 'JANA   NOVÁKOVÁ '],
    ['Jana Nováková', 'Jana Nováková'],
    ['Straße Müller', 'STRASSE MÜLLER'],
    ['  Ondřej\tRafaj\n', 'ondřej rafaj'],
  ]
  for (const [a, b] of equal) assert.equal(foldContactName(a), foldContactName(b), `${a} / ${b}`)
  const different: Array<[string, string]> = [
    ['Žofie Kučerová', 'Zofie Kucerova'],
    ['Ondřej Rafaj', 'ondrej rafaj'],
    ['KiloMayo Support', 'Kilo Mayo Support'],
    ['Юлия Петрова', 'Yulia Petrova'],
  ]
  for (const [a, b] of different) assert.notEqual(foldContactName(a), foldContactName(b), `${a} / ${b}`)
})

test('a label that is empty, or the identity’s own key, names nobody', () => {
  assert.equal(contactNameKey(null, 'jana@example.cz'), null)
  assert.equal(contactNameKey('   ', 'jana@example.cz'), null)
  assert.equal(contactNameKey('Jana@Example.cz', 'jana@example.cz'), null)
  assert.equal(contactNameKey('Jana Nováková', 'jana@example.cz'), 'jana nováková')
})

test('the projection pins the NFC label, so NFD and NFC spellings share one hash', () => {
  assert.equal(contactNameContentHash('Jana Nováková'), contactNameContentHash('Jana Nováková'))
  assert.match(contactNameContentHash('Jana'), /^[a-f0-9]{64}$/)
})

test('an email sender’s name is the display part of a named address, and a bare address has none', () => {
  assert.equal(emailSenderLabel('"Jana Nováková" <jana@example.cz>'), 'Jana Nováková')
  assert.equal(emailSenderLabel('Jana Nováková <jana@example.cz>'), 'Jana Nováková')
  assert.equal(emailSenderLabel('jana@example.cz'), null)
  assert.equal(emailSenderLabel('"" <jana@example.cz>'), null)
})
