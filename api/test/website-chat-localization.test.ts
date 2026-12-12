import assert from 'node:assert/strict'
import { it } from 'node:test'
import { WebsiteChatAppearanceSchema, WebsiteChatIntakeSchema, type WebsiteChatStartInput } from '@nessie/schemas'
import { visitorFactsFor } from '../src/services/comms/website-chat-public/start-input.js'

const intake = WebsiteChatIntakeSchema.parse({ consent: { required: true, text: 'Original terms' } })
const input: WebsiteChatStartInput = { visitorId: 'visitor-0001', pageUrl: 'https://example.com/help', language: 'cs',
  message: 'čau, jakto?', consentText: 'Souhlasím.', consentSourceText: 'Original terms',
  consentAcceptedAt: '2026-11-15T12:00:00Z' }
const widget = (localization: unknown) => ({ intake, origin: 'https://example.com',
  appearance: WebsiteChatAppearanceSchema.parse({ localization }) })

it('records the displayed translation and refuses changed source or translated terms', () => {
  const value = widget({ translations: { cs: { consentText: 'Souhlasím.' } } })
  const result = visitorFactsFor(input, value)
  assert.ok('facts' in result)
  assert.equal(result.facts.consent?.text, 'Souhlasím.')
  for (const patch of [{ consentSourceText: 'Old terms' }, { consentText: 'Different terms' }]) {
    const rejected = visitorFactsFor({ ...input, ...patch }, value)
    assert.ok('refused' in rejected)
    assert.equal(rejected.refused.code, 'CONSENT_CHANGED')
  }
})

it('accepts website-managed consent only with an explicit key and unchanged source terms', () => {
  const value = widget({ mode: 'website', keys: { consentText: 'website.terms' } })
  const result = visitorFactsFor(input, value)
  assert.ok('facts' in result)
  assert.equal(result.facts.consent?.text, 'Souhlasím.')
  assert.ok('refused' in visitorFactsFor(input, widget({ mode: 'website' })))
  assert.ok('refused' in visitorFactsFor({ ...input, consentSourceText: 'Old' }, value))
  assert.ok('refused' in visitorFactsFor({ ...input, consentSourceText: undefined }, value))
})
