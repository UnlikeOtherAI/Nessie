import assert from 'node:assert/strict'
import test from 'node:test'

import type { CommsCustomerImportProperty, ContactFormField } from '@nessie/schemas'

import {
  checkContactFormFields,
  contactFormRecordInput,
  contactFormStarterFields,
  readContactFormSubmit,
} from '../src/contact-form-fields.js'
import { NewsletterError } from '../src/newsletter-errors.js'

/*
 * What a contact form may ask and what a submit must say
 * (docs/standards/contact-forms.md → "A form", "A submit"), with no database:
 * a new form's fields from the CRM's own properties, a save held to them, and
 * every field kind's reading of a submit.
 */

const property = (
  key: string, type: CommsCustomerImportProperty['type'], extra: Partial<CommsCustomerImportProperty> = {},
): CommsCustomerImportProperty => ({
  hasDefault: false, identity: null, isName: false, key, label: key, multi: false, options: [], providerType: type,
  required: false, type, writable: true, ...extra,
})

const HUBSPOT = [
  property('email', 'email', { identity: 'email' }),
  property('firstname', 'text', { isName: true }),
  property('lastname', 'text'),
  property('mobilephone', 'phone'),
]

const field = (tag: string, kind: ContactFormField['kind'], extra: Partial<ContactFormField> = {}): ContactFormField =>
  ({ help: '', kind, label: tag, options: [], propertyKey: null, required: false, tag, ...extra })

const FORM: ContactFormField[] = [
  field('EMAIL', 'email', { propertyKey: 'email', required: true }),
  field('NAME', 'text', { propertyKey: 'firstname' }),
  field('MESSAGE', 'textarea', { required: true }),
  field('TOPIC', 'select', { options: [{ label: 'A', value: 'a' }] }),
  field('SIZE', 'radio', { options: [{ label: 'S', value: 's' }, { label: 'L', value: 'l' }] }),
  field('DAYS', 'checkboxes', { options: [{ label: 'Mon', value: 'mon' }, { label: 'Fri', value: 'fri' }] }),
  field('ADULT', 'checkbox'),
  field('MARKETING', 'consent'),
]

test('a new form’s fields name HubSpot’s own properties, and the message and the box none', () => {
  const fields = contactFormStarterFields('en-GB', HUBSPOT)
  assert.deepEqual(fields.map((entry) => [entry.tag, entry.propertyKey]), [
    ['EMAIL', 'email'], ['FNAME', 'firstname'], ['LNAME', 'lastname'], ['PHONE', 'mobilephone'],
    ['MESSAGE', null], ['MARKETING', null],
  ])
  // A CRM with no email identity cannot take anybody.
  assert.throws(() => contactFormStarterFields('en-GB', [property('firstname', 'text')]),
    (error: unknown) => error instanceof NewsletterError && error.code === 'CONTACT_FORM_FIELD_INVALID')
  checkContactFormFields(fields, HUBSPOT)
})

test('a submit is read kind by kind', () => {
  const ready = readContactFormSubmit(FORM, {
    ADULT: 'yes', DAYS: ['fri', 'mon', 'fri'], EMAIL: ' Jana@Example.com ', MARKETING: 'yes', MESSAGE: ' Hi ',
    NAME: 'Jana', SIZE: 's', STRAY: 'x', TOPIC: '',
  })
  assert.deepEqual(ready, {
    email: 'jana@example.com', kind: 'ready', marketing: true,
    values: { ADULT: 'yes', DAYS: ['mon', 'fri'], EMAIL: 'jana@example.com', MARKETING: 'yes', MESSAGE: 'Hi', NAME: 'Jana', SIZE: 's' },
  })
  const refused = (input: Record<string, string | string[]>) => {
    const reading = readContactFormSubmit(FORM, { EMAIL: 'jana@example.com', MESSAGE: 'Hi', ...input })
    return reading.kind === 'refused' ? [reading.field, reading.refusal] : null
  }
  assert.deepEqual(refused({ EMAIL: 'nope' }), ['EMAIL', 'email'])
  assert.deepEqual(refused({ MESSAGE: '' }), ['MESSAGE', 'required'])
  assert.deepEqual(refused({ MESSAGE: 'x'.repeat(5_001) }), ['MESSAGE', 'tooLong'])
  assert.deepEqual(refused({ NAME: 'x'.repeat(501) }), ['NAME', 'tooLong'])
  assert.deepEqual(refused({ TOPIC: 'b' }), ['TOPIC', 'required'])
  assert.deepEqual(refused({ SIZE: ['s', 'l'] }), ['SIZE', 'required'])
  assert.deepEqual(refused({ DAYS: 'sun' }), ['DAYS', 'required'])
  assert.deepEqual(refused({ ADULT: 'true' }), ['ADULT', 'required'])
  assert.equal(refused({ MESSAGE: 'x'.repeat(5_000) }), null)
  assert.equal((readContactFormSubmit(FORM, { EMAIL: 'a@b.co', MESSAGE: 'Hi' }) as { marketing: boolean }).marketing, false)
})

test('the record is made from the fields that name a property, as text', () => {
  assert.deepEqual(contactFormRecordInput(FORM, { DAYS: ['mon'], EMAIL: 'jana@example.com', MESSAGE: 'Hi', NAME: 'Jana' }), {
    fields: [{ propertyKey: 'email', tag: 'EMAIL' }, { propertyKey: 'firstname', tag: 'NAME' }],
    values: { EMAIL: 'jana@example.com', NAME: 'Jana' },
  })
})
