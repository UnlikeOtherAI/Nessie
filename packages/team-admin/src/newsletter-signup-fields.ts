import { normalizeOutboundAddress } from '@nessie/agent-mail'
import {
  NEWSLETTER_SIGNUP_EMAIL_TAG,
  NEWSLETTER_SIGNUP_LIMITS,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSignupFieldOptionSchema,
  newsletterSignupFieldKindFor,
  newsletterSignupHoneypotName,
  type CommsCustomerImportProperty,
  type NewsletterSignupField,
  type NewsletterSignupProperty,
  type UiLanguage,
} from '@nessie/schemas'

import { NewsletterError } from './newsletter-errors.js'
import { publicFormHoneypotFilled } from './public-form-challenges.js'

/**
 * What a signup form may ask and what a submit must say
 * (docs/standards/newsletter-signup-forms.md). A field is written to a CRM
 * property when the person is added, so a form asks only for what the
 * import's own property reading says can be written, in a kind a stranger can
 * type; and a submit is held to the form's own fields before anything is kept.
 */

type AskableType = NewsletterSignupProperty['type']
const ASKABLE: ReadonlySet<string> = new Set<AskableType>(['text', 'personal_name', 'email', 'phone', 'enum'])

type AskableProperty = CommsCustomerImportProperty & { type: AskableType }

const askable = (property: CommsCustomerImportProperty): property is AskableProperty =>
  property.writable && ASKABLE.has(property.type)

/**
 * The CRM's properties as a form may ask for them, from the import's reading
 * of the CRM as the person asking. A choice offers at most a form's number of
 * options, so a long list of the CRM's is offered from its start.
 */
export const newsletterSignupProperties = (
  properties: readonly CommsCustomerImportProperty[],
): NewsletterSignupProperty[] => properties.filter(askable).map((property) => ({
  identity: property.identity,
  isName: property.isName,
  key: property.key,
  label: property.label,
  options: property.type === 'enum'
    ? property.options.flatMap((option) => {
      const parsed = NewsletterSignupFieldOptionSchema.safeParse(option)
      return parsed.success ? [parsed.data] : []
    }).slice(0, NEWSLETTER_SIGNUP_LIMITS.fieldOptions)
    : [],
  type: property.type,
}))

const fieldInvalid = (tags: string[]): NewsletterError =>
  new NewsletterError('NEWSLETTER_FORM_FIELD_INVALID', 'A field asks for something the CRM cannot take', { tags })

/** The property every form's email field is written to: the CRM's email identity, which duplicates are found by. */
export const newsletterSignupEmailProperty = (properties: readonly CommsCustomerImportProperty[]): string => {
  const property = properties.find((entry) => askable(entry) && entry.type === 'email' && entry.identity === 'email')
  if (!property) throw fieldInvalid([NEWSLETTER_SIGNUP_EMAIL_TAG])
  return property.key
}

/**
 * Every field names a property the CRM has, can be written, and is asked for
 * in its own kind; the email field is the email identity; a choice offers
 * only the property's own options; and no property is asked twice, except a
 * person's name, whose given and family name are joined in field order.
 */
export const checkNewsletterSignupFields = (
  fields: readonly NewsletterSignupField[],
  properties: readonly CommsCustomerImportProperty[],
): void => {
  const byKey = new Map(properties.filter(askable).map((property) => [property.key, property]))
  const asked = new Map<string, number>()
  for (const field of fields) asked.set(field.propertyKey, (asked.get(field.propertyKey) ?? 0) + 1)
  const invalid = fields.filter((field) => {
    const property = byKey.get(field.propertyKey)
    if (!property || newsletterSignupFieldKindFor(property) !== field.kind) return true
    if (field.kind === 'email' && property.identity !== 'email') return true
    if (field.options.some((option) => !property.options.some((offered) => offered.value === option.value))) return true
    return (asked.get(field.propertyKey) ?? 0) > 1 && property.type !== 'personal_name'
  })
  if (invalid.length > 0) throw fieldInvalid(invalid.map((field) => field.tag))
}

/** A new form's one field, in the form's language: the email, written to the CRM's email identity. */
export const newsletterSignupStarterFields = (
  language: UiLanguage,
  emailPropertyKey: string,
): NewsletterSignupField[] => [{
  help: '',
  kind: 'email',
  label: NEWSLETTER_SIGNUP_WORDS[language].emailLabel,
  options: [],
  propertyKey: emailPropertyKey,
  required: true,
  tag: NEWSLETTER_SIGNUP_EMAIL_TAG,
}]

/** A filled honeypot: no person sees the field, so whatever filled it is not a person. */
export const newsletterSignupIsBot = (formId: string, input: Readonly<Record<string, string>>): boolean =>
  publicFormHoneypotFilled(input[newsletterSignupHoneypotName(formId)])

/** Which of the fixed refusals a submit earned, and the field it is about. */
export type NewsletterSubscribeRefusal = { field: string; refusal: 'email' | 'required' }

export type NewsletterSubscribeReading =
  | { email: string; kind: 'ready'; values: Record<string, string> }
  | ({ kind: 'refused' } & NewsletterSubscribeRefusal)

/**
 * A submit held to the form: the address first, then every field in the
 * form's order — a required one has a value, none is longer than a person may
 * type, and a choice is one of its options. Tags the form does not have are
 * not read; empty values are not kept.
 */
export const readNewsletterSubscribe = (
  fields: readonly NewsletterSignupField[],
  input: Readonly<Record<string, string>>,
): NewsletterSubscribeReading => {
  const typed = input[NEWSLETTER_SIGNUP_EMAIL_TAG] ?? ''
  const email = typed.length <= NEWSLETTER_SIGNUP_LIMITS.fieldValueCharacters ? normalizeOutboundAddress(typed) : null
  if (!email) return { field: NEWSLETTER_SIGNUP_EMAIL_TAG, kind: 'refused', refusal: 'email' }
  const values: Record<string, string> = { [NEWSLETTER_SIGNUP_EMAIL_TAG]: email }
  for (const field of fields) {
    if (field.kind === 'email') continue
    const value = (input[field.tag] ?? '').trim()
    const refused = value.length > NEWSLETTER_SIGNUP_LIMITS.fieldValueCharacters
      || (field.required && value === '')
      || (field.kind === 'choice' && value !== '' && !field.options.some((option) => option.value === value))
    if (refused) return { field: field.tag, kind: 'refused', refusal: 'required' }
    if (value !== '') values[field.tag] = value
  }
  return { email, kind: 'ready', values }
}
