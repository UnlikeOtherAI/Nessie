import assert from 'node:assert/strict'
import test from 'node:test'

import { renderContactFormMarketingEmail, renderContactFormNotifyEmail } from '../contact-form-email.js'
import type { ContactFormField } from '../contact-forms.js'
import { CONTACT_FORM_WORDS } from '../contact-form-words.js'
import { renderNewsletterSignupConfirmationEmail } from '../newsletter-signup-email.js'
import { newsletterConsentFrom, NEWSLETTER_CONSENT_NO_ACT_AT } from '../newsletter-consent-crm.js'

/*
 * A contact form's two emails (docs/standards/contact-forms.md → "The
 * emails"): the marketing confirmation in the signup confirmation's shape and
 * the contact form's words, and the note that tells the team.
 */

const FIELDS: Array<Pick<ContactFormField, 'kind' | 'label' | 'options' | 'tag'>> = [
  { kind: 'email', label: 'Email', options: [], tag: 'EMAIL' },
  { kind: 'textarea', label: 'Message', options: [], tag: 'MESSAGE' },
  { kind: 'select', label: 'Topic', options: [{ label: 'Coffee & tea', value: 'drinks' }], tag: 'TOPIC' },
  { kind: 'checkboxes', label: 'Days', options: [{ label: 'Monday', value: 'mon' }, { label: 'Friday', value: 'fri' }], tag: 'DAYS' },
  { kind: 'checkbox', label: 'Over 18', options: [], tag: 'ADULT' },
  { kind: 'text', label: 'Company', options: [], tag: 'COMPANY' },
]

test('the marketing confirmation is the signup confirmation’s shape in the contact form’s words', () => {
  const email = renderContactFormMarketingEmail({
    confirmUrl: 'https://api.nessie.test/api/contact/confirm/abc.def', email: 'jana@example.com', language: 'en-GB',
    postalAddress: '1 Roast Street\nPrague', teamName: 'Acme <Coffee>',
  })
  const words = CONTACT_FORM_WORDS['en-GB'].marketingEmail
  assert.equal(email.subject, 'Confirm your email for news from Acme <Coffee>')
  assert.equal(email.previewText, 'Confirm that you want news and offers from Acme <Coffee>.')
  assert.match(email.html, /href="https:\/\/api\.nessie\.test\/api\/contact\/confirm\/abc\.def"/)
  assert.match(email.html, /Acme &lt;Coffee&gt;/)
  assert.equal(email.html.includes('<Coffee>'), false, 'the team’s name is escaped')
  assert.match(email.text, new RegExp(`${words.button}: https://api\\.nessie\\.test/api/contact/confirm/abc\\.def`))
  assert.match(email.text, /1 Roast Street\nPrague/)
  // The signup's own email is still drawn the same way.
  const signup = renderNewsletterSignupConfirmationEmail({
    confirmUrl: 'https://api.nessie.test/x', email: 'jana@example.com', formTitle: 'News', language: 'en-GB',
    postalAddress: '', teamName: 'Acme',
  })
  assert.match(signup.html, /href="https:\/\/api\.nessie\.test\/x"/)
})

test('the note to the team has every answer under its label, a choice by its label, and whether they asked for news', () => {
  const note = renderContactFormNotifyEmail({
    email: 'jana@example.com', fields: FIELDS, formTitle: 'Get in touch', language: 'en-GB', marketing: true,
    name: 'Jana Nováková',
    values: { ADULT: 'yes', DAYS: ['mon', 'fri'], EMAIL: 'jana@example.com', MESSAGE: 'Hello <b>there</b>\nBye', TOPIC: 'drinks' },
  })
  assert.equal(note.subject, 'Get in touch: a message from Jana Nováková')
  assert.match(note.text, /^Jana Nováková wrote through "Get in touch"\./)
  assert.match(note.text, /Message:\nHello <b>there<\/b>\nBye/)
  assert.match(note.text, /Topic:\nCoffee & tea/)
  assert.match(note.text, /Days:\nMonday, Friday/)
  assert.match(note.text, /Over 18:\n✓/)
  assert.equal(note.text.includes('Company'), false, 'an empty answer is left out')
  assert.match(note.text, /They also asked for news and offers/)
  assert.match(note.text, /Reply to this email to answer Jana Nováková\./)
  assert.match(note.html, /Hello &lt;b&gt;there&lt;\/b&gt;/)
  assert.equal(note.html.includes('<b>there'), false)

  const nameless = renderContactFormNotifyEmail({
    email: 'petr@example.com', fields: FIELDS, formTitle: 'Get in touch', language: 'en-GB', marketing: false,
    name: '', values: { EMAIL: 'petr@example.com', MESSAGE: 'Hi' },
  })
  assert.equal(nameless.subject, 'Get in touch: a message from petr@example.com')
  assert.equal(nameless.text.includes('news and offers'), false)
})

test('a consent written with no act of its own reads as consent nobody set', () => {
  assert.deepEqual(newsletterConsentFrom({ at: NEWSLETTER_CONSENT_NO_ACT_AT, source: 'contact_form', state: 'not_confirmed' }),
    { at: null, source: null, state: 'not_confirmed' })
  assert.deepEqual(newsletterConsentFrom({ at: '2026-10-16T10:00:00.000Z', source: 'contact_form', state: 'confirmed' }),
    { at: '2026-10-16T10:00:00.000Z', source: 'contact_form', state: 'confirmed' })
})
