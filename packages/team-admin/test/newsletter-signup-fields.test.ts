import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NEWSLETTER_SIGNUP_WORDS,
  newsletterSignupHoneypotName,
  type CommsCustomerImportProperty,
  type NewsletterSignupField,
} from '@nessie/schemas'

import { NewsletterError } from '../src/newsletter-errors.js'
import { newsletterConsentWriteKey } from '../src/newsletter-consent.js'
import {
  checkNewsletterSignupFields,
  newsletterSignupEmailProperty,
  newsletterSignupIsBot,
  newsletterSignupProperties,
  newsletterSignupStarterFields,
  readNewsletterSubscribe,
} from '../src/newsletter-signup-fields.js'

/**
 * The rules a signup form is held to (docs/standards/newsletter.md → "Signup
 * forms"), as pure functions: what the CRM lets a form ask, and what a submit
 * must say before anything is kept.
 */

const property = (
  key: string, type: CommsCustomerImportProperty['type'], extra: Partial<CommsCustomerImportProperty> = {},
): CommsCustomerImportProperty => ({
  hasDefault: false, identity: null, isName: false, key, label: key, multi: false, options: [], providerType: type,
  required: false, type, writable: true, ...extra,
})

const PROPERTIES = [
  property('emails', 'email', { identity: 'email' }),
  property('name', 'personal_name', { isName: true }),
  property('phone', 'phone', { identity: 'phone' }),
  property('topic', 'enum', { options: [
    { label: 'Coffee', value: 'opt-coffee' }, { label: '', value: 'opt-blank' },
    ...Array.from({ length: 60 }, (_, index) => ({ label: `Option ${index}`, value: `opt-${index}` })),
  ] }),
  property('score', 'number'),
  property('locked', 'text', { writable: false }),
]

const field = (tag: string, propertyKey: string, kind: NewsletterSignupField['kind'] = 'text',
  extra: Partial<NewsletterSignupField> = {}): NewsletterSignupField =>
  ({ help: '', kind, label: tag, options: [], propertyKey, required: false, tag, ...extra })

const EMAIL = field('EMAIL', 'emails', 'email', { required: true })

test('a form asks only for writable properties a stranger can type, with at most a form’s options', () => {
  const offered = newsletterSignupProperties(PROPERTIES)
  assert.deepEqual(offered.map((entry) => entry.key), ['emails', 'name', 'phone', 'topic'])
  const topic = offered.find((entry) => entry.key === 'topic')
  assert.equal(topic?.options.length, 50)
  assert.equal(topic?.options.some((option) => option.value === 'opt-blank'), false)
  assert.equal(newsletterSignupEmailProperty(PROPERTIES), 'emails')
  assert.throws(() => newsletterSignupEmailProperty([property('emails', 'email')]),
    (error: unknown) => error instanceof NewsletterError && error.code === 'NEWSLETTER_FORM_FIELD_INVALID')
})

test('fields are checked against the CRM, naming every tag at fault', () => {
  checkNewsletterSignupFields([EMAIL, field('FNAME', 'name'), field('LNAME', 'name'),
    field('TOPIC', 'topic', 'choice', { options: [{ label: 'Our coffee', value: 'opt-coffee' }] })], PROPERTIES)
  const tagsOf = (fields: NewsletterSignupField[]): unknown => {
    try {
      checkNewsletterSignupFields(fields, PROPERTIES)
      return null
    } catch (error) {
      assert.ok(error instanceof NewsletterError)
      return error.details?.tags
    }
  }
  assert.deepEqual(tagsOf([EMAIL, field('PHONE', 'phone')]), ['PHONE'])
  assert.deepEqual(tagsOf([EMAIL, field('SCORE', 'score'), field('LOCK', 'locked')]), ['SCORE', 'LOCK'])
  assert.deepEqual(tagsOf([EMAIL, field('A', 'phone', 'phone'), field('B', 'phone', 'phone')]), ['A', 'B'])
  assert.deepEqual(tagsOf([EMAIL, field('TOPIC', 'topic', 'choice', { options: [{ label: 'Tea', value: 'opt-tea' }] })]),
    ['TOPIC'])
  assert.deepEqual(tagsOf([field('EMAIL', 'phone', 'email', { required: true })]), ['EMAIL'])
})

test('a new form’s one field is the email, in the form’s language', () => {
  assert.deepEqual(newsletterSignupStarterFields('fr', 'emails'), [{
    help: '', kind: 'email', label: NEWSLETTER_SIGNUP_WORDS.fr.emailLabel, options: [], propertyKey: 'emails',
    required: true, tag: 'EMAIL',
  }])
})

test('a submit is held to the form: the address, then each field in order', () => {
  const fields = [EMAIL, field('FNAME', 'name', 'text', { required: true }),
    field('TOPIC', 'topic', 'choice', { options: [{ label: 'Coffee', value: 'opt-coffee' }] })]
  assert.deepEqual(readNewsletterSubscribe(fields, { EMAIL: ' Jana@Example.TEST ', FNAME: ' Jana ', OTHER: 'x' }), {
    email: 'jana@example.test', kind: 'ready', values: { EMAIL: 'jana@example.test', FNAME: 'Jana' },
  })
  assert.deepEqual(readNewsletterSubscribe(fields, { EMAIL: 'jana', FNAME: 'Jana' }),
    { field: 'EMAIL', kind: 'refused', refusal: 'email' })
  // The address is looked at first, whatever else is missing.
  assert.deepEqual(readNewsletterSubscribe(fields, {}), { field: 'EMAIL', kind: 'refused', refusal: 'email' })
  assert.deepEqual(readNewsletterSubscribe(fields, { EMAIL: 'jana@example.test' }),
    { field: 'FNAME', kind: 'refused', refusal: 'required' })
  assert.deepEqual(readNewsletterSubscribe(fields, { EMAIL: 'jana@example.test', FNAME: 'x'.repeat(501) }),
    { field: 'FNAME', kind: 'refused', refusal: 'required' })
  assert.deepEqual(readNewsletterSubscribe(fields, { EMAIL: 'jana@example.test', FNAME: 'Jana', TOPIC: 'opt-tea' }),
    { field: 'TOPIC', kind: 'refused', refusal: 'required' })
})

test('the honeypot is a field nobody sees: empty or absent is a person', () => {
  const formId = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const name = newsletterSignupHoneypotName(formId)
  assert.equal(newsletterSignupIsBot(formId, {}), false)
  assert.equal(newsletterSignupIsBot(formId, { [name]: ' ' }), false)
  assert.equal(newsletterSignupIsBot(formId, { [name]: 'https://spam.test' }), true)
})

test('a consent write is named by the team, the address’s hash and the moment of the act', () => {
  const job = { at: '2026-10-16T12:00:00.000Z', email: 'jana@example.test', teamId: 'a1b2c3d4-0000-4000-8000-000000000000' }
  const key = newsletterConsentWriteKey(job)
  assert.match(key, /^newsletter-consent:a1b2c3d4-0000-4000-8000-000000000000:[0-9a-f]{16}:2026-10-16T12:00:00.000Z$/)
  assert.equal(key.includes('jana'), false)
  assert.notEqual(newsletterConsentWriteKey({ ...job, at: '2026-10-16T12:00:01.000Z' }), key)
})
