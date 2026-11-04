import assert from 'node:assert/strict'
import test from 'node:test'

import { outreachMessageFor } from '../src/outreach/render.js'
import { outreachConsentSkip } from '../src/outreach/stops.js'

test('a reviewed marketing text preserves its frozen opt-out line in the recipient’s language', () => {
  const czech = outreachMessageFor({ body: 'Ahoj {{first_name}}, v sobotu máme zavřeno.\nOdhlášení: odpovězte STOP',
    subject: null }, { first_name: 'Jana' })
  assert.deepEqual(czech, { body: 'Ahoj Jana, v sobotu máme zavřeno.\nOdhlášení: odpovězte STOP', ok: true,
    subject: null })
  const german = outreachMessageFor({ body: 'Hallo {{first_name}}, Samstag geschlossen.\nSTOP zum Abmelden',
    subject: null }, { first_name: 'Kurt' })
  assert.equal(german.ok && german.body, 'Hallo Kurt, Samstag geschlossen.\nSTOP zum Abmelden')
  const service = outreachMessageFor({ body: 'Hi {{first_name}}', subject: null }, { first_name: 'Sam' })
  assert.equal(service.ok && service.body, 'Hi Sam', 'a service text carries no marketing opt-out')
})

test('slang and misspellings are sent exactly as written; only the fields change', () => {
  const message = outreachMessageFor({
    body: 'yo {{first_name}}!! ur bookin 4 {{slot}} is cancled :( sry', subject: 'heads up {{first_name}}' },
  { first_name: 'Dee', slot: 'sat nite' })
  assert.deepEqual(message, { body: 'yo Dee!! ur bookin 4 sat nite is cancled :( sry', ok: true,
    subject: 'heads up Dee' })
})

test('a field with no value fails the message, naming every one missing', () => {
  assert.deepEqual(outreachMessageFor({ body: 'Dear {{first_name}}, {{booking}}', subject: null },
    { first_name: '  ' }), { missing: ['first_name', 'booking'], ok: false })
})

test('marketing needs confirmed consent; service needs none', () => {
  assert.equal(outreachConsentSkip('marketing', null), 'not_confirmed')
  assert.equal(outreachConsentSkip('marketing', { at: null, source: null, state: 'not_confirmed' }), 'not_confirmed')
  assert.equal(outreachConsentSkip('marketing', { at: null, source: 'unsubscribe', state: 'declined' }), 'declined')
  assert.equal(outreachConsentSkip('marketing', { at: null, source: 'signup_form', state: 'confirmed' }), null)
  assert.equal(outreachConsentSkip('service', { at: null, source: 'unsubscribe', state: 'declined' }), null)
})
