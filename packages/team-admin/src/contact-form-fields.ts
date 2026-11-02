import { normalizeOutboundAddress } from '@nessie/agent-mail'
import {
  CONTACT_FORM_CHOICE_KINDS,
  CONTACT_FORM_CONSENT_TAG,
  CONTACT_FORM_EMAIL_TAG,
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_WORDS,
  contactFormHoneypotName,
  type CommsCustomerImportProperty,
  type ContactFormField,
  type ContactFormFieldKind,
  type ContactFormValue,
  type NewsletterSignupProperty,
  type UiLanguage,
} from '@nessie/schemas'

import { NewsletterError } from './newsletter-errors.js'
import { newsletterSignupProperties } from './newsletter-signup-fields.js'
import { publicFormHoneypotFilled } from './public-form-challenges.js'

/**
 * What a contact form may ask and what a submit must say
 * (docs/standards/contact-forms.md). A field that names a CRM property is
 * written to it with the record, so it is held to the CRM's properties as the
 * signup forms' are, read the same way (`newsletterSignupProperties`); a field
 * that names none is kept on the submission only. A submit is held to the
 * form's own fields, kind by kind, before anything is kept.
 */

type PropertyType = NewsletterSignupProperty['type']

/** The CRM property types each kind may be written to; a tick box and the marketing box are kept on the submission. */
const WRITES: Record<ContactFormFieldKind, readonly PropertyType[]> = {
  checkbox: [],
  checkboxes: [],
  consent: [],
  email: ['email'],
  phone: ['phone'],
  radio: ['enum'],
  select: ['enum'],
  text: ['text', 'personal_name'],
  textarea: ['text'],
}

const fieldInvalid = (tags: string[]): NewsletterError =>
  new NewsletterError('CONTACT_FORM_FIELD_INVALID', 'A field asks for something the CRM cannot take', { tags })

/**
 * Every field that names a property names one the CRM has and can write, in
 * a type its kind may be written to; the email field names the CRM's email
 * identity; a choice offers only the property's own options; and no property
 * is named twice, except a person's name, whose given and family name are
 * joined in field order.
 */
export const checkContactFormFields = (
  fields: readonly ContactFormField[],
  properties: readonly CommsCustomerImportProperty[],
): void => {
  const byKey = new Map(newsletterSignupProperties(properties).map((property) => [property.key, property]))
  const asked = new Map<string, number>()
  for (const field of fields) {
    if (field.propertyKey !== null) asked.set(field.propertyKey, (asked.get(field.propertyKey) ?? 0) + 1)
  }
  const invalid = fields.filter((field) => {
    if (field.propertyKey === null) return false
    const property = byKey.get(field.propertyKey)
    if (!property || !WRITES[field.kind].includes(property.type)) return true
    if (field.kind === 'email' && property.identity !== 'email') return true
    if (field.options.some((option) => !property.options.some((offered) => offered.value === option.value))) return true
    return (asked.get(field.propertyKey) ?? 0) > 1 && property.type !== 'personal_name'
  })
  if (invalid.length > 0) throw fieldInvalid(invalid.map((field) => field.tag))
}

/**
 * A new form's fields, in the form's language: the email, written to the
 * CRM's email identity; a first and a last name, written to the CRM's name
 * (a DeepCRM name takes both, joined; HubSpot keeps the family name in
 * `lastname`); a phone, written to the CRM's phone; the message, kept on the
 * submission; and the marketing tick box. A property the CRM has not got
 * leaves its field on the submission only.
 */
export const contactFormStarterFields = (
  language: UiLanguage,
  properties: readonly CommsCustomerImportProperty[],
): ContactFormField[] => {
  const askable = newsletterSignupProperties(properties)
  const email = askable.find((property) => property.type === 'email' && property.identity === 'email')
  if (!email) throw fieldInvalid([CONTACT_FORM_EMAIL_TAG])
  const name = askable.find((property) => property.isName && WRITES.text.includes(property.type))
  const family = name?.type === 'personal_name'
    ? name
    : askable.find((property) => property.key === 'lastname' && property.type === 'text')
  const phone = askable.find((property) => property.type === 'phone' && property.identity === 'phone')
    ?? askable.find((property) => property.type === 'phone')
  const words = CONTACT_FORM_WORDS[language].defaults
  const field = (
    tag: string, kind: ContactFormFieldKind, label: string, propertyKey: string | null, required: boolean,
  ): ContactFormField => ({ help: '', kind, label, options: [], propertyKey, required, tag })
  return [
    field(CONTACT_FORM_EMAIL_TAG, 'email', words.email, email.key, true),
    field('FNAME', 'text', words.firstName, name?.key ?? null, false),
    field('LNAME', 'text', words.lastName, family?.key ?? null, false),
    field('PHONE', 'phone', words.phone, phone?.key ?? null, false),
    field('MESSAGE', 'textarea', words.message, null, true),
    field(CONTACT_FORM_CONSENT_TAG, 'consent', words.consent, null, false),
  ]
}

/** A filled honeypot: answered as a success, and nothing is kept. */
export const contactFormIsBot = (formId: string, input: Readonly<Record<string, unknown>>): boolean =>
  publicFormHoneypotFilled(input[contactFormHoneypotName(formId)])

/** What a submit posts: one value per tag, or several for a field sent more than once (`checkboxes`). */
export type ContactFormInput = Readonly<Record<string, string | readonly string[]>>

/** Which of the fixed refusals a submit earned, and the field it is about. */
export type ContactFormRefusal = { field: string; refusal: 'email' | 'required' | 'tooLong' }

export type ContactFormReading =
  | { email: string; kind: 'ready'; marketing: boolean; values: Record<string, ContactFormValue> }
  | ({ kind: 'refused' } & ContactFormRefusal)

/** The most a person may write into a field of this kind. */
const longest = (kind: ContactFormFieldKind): number =>
  kind === 'textarea' ? CONTACT_FORM_LIMITS.messageCharacters : CONTACT_FORM_LIMITS.fieldValueCharacters

/**
 * A submit held to the form: the address first, then every field in the
 * form's order. A required field has a value; nothing is longer than a person
 * may write there; a dropdown or radio choice is one value, and an offered
 * one; `checkboxes` takes any of its offered values, each once; a tick box is
 * `yes` or absent. Tags the form does not have are not read, and empty values
 * are not kept. A ticked marketing box is `marketing`.
 */
export const readContactFormSubmit = (
  fields: readonly ContactFormField[],
  input: ContactFormInput,
): ContactFormReading => {
  const refuse = (field: string, refusal: ContactFormRefusal['refusal']): ContactFormReading =>
    ({ field, kind: 'refused', refusal })
  const typed = input[CONTACT_FORM_EMAIL_TAG] ?? ''
  const email = typeof typed === 'string' && typed.length <= CONTACT_FORM_LIMITS.fieldValueCharacters
    ? normalizeOutboundAddress(typed) : null
  if (!email) return refuse(CONTACT_FORM_EMAIL_TAG, 'email')
  const values: Record<string, ContactFormValue> = { [CONTACT_FORM_EMAIL_TAG]: email }
  let marketing = false
  for (const field of fields) {
    if (field.kind === 'email') continue
    const given = input[field.tag]
    const offered = new Set(field.options.map((option) => option.value))
    if (field.kind === 'checkboxes') {
      const said = given === undefined ? [] : typeof given === 'string' ? [given] : given
      const ticked = new Set(said.map((value) => value.trim()).filter(Boolean))
      if ([...ticked].some((value) => !offered.has(value))) return refuse(field.tag, 'required')
      if (field.required && ticked.size === 0) return refuse(field.tag, 'required')
      // Kept in the form's own order, whatever order they were posted in.
      const picked = field.options.map((option) => option.value).filter((value) => ticked.has(value))
      if (picked.length > 0) values[field.tag] = picked
      continue
    }
    // One answer for every other kind: a field posted twice is not one a form of this kind sends.
    if (typeof given !== 'string' && given !== undefined) return refuse(field.tag, 'required')
    const value = (given ?? '').trim()
    if (value.length > longest(field.kind)) return refuse(field.tag, 'tooLong')
    if (field.required && value === '') return refuse(field.tag, 'required')
    if (value === '') continue
    const tickBox = field.kind === 'checkbox' || field.kind === 'consent'
    if (tickBox && value !== 'yes') return refuse(field.tag, 'required')
    if (CONTACT_FORM_CHOICE_KINDS.includes(field.kind) && !offered.has(value)) return refuse(field.tag, 'required')
    values[field.tag] = value
    if (field.kind === 'consent') marketing = true
  }
  return { email, kind: 'ready', marketing, values }
}

/**
 * The record a submission asks the CRM to make or match: the values of the
 * fields that name a property, as text, by tag. `checkboxes` and tick boxes
 * never name one, so every value here is one string.
 */
export const contactFormRecordInput = (
  fields: readonly ContactFormField[],
  values: Readonly<Record<string, ContactFormValue>>,
): { fields: Array<{ propertyKey: string; tag: string }>; values: Record<string, string> } => {
  const named = fields.flatMap((field) => (field.propertyKey !== null && WRITES[field.kind].length > 0
    ? [{ propertyKey: field.propertyKey, tag: field.tag }] : []))
  const text: Record<string, string> = {}
  for (const { tag } of named) {
    const value = values[tag]
    if (typeof value === 'string' && value) text[tag] = value
  }
  return { fields: named, values: text }
}
