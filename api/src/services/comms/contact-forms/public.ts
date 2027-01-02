import {
  CONTACT_FORM_EMAIL_TAG,
  CONTACT_FORM_LIMITS,
  CONTACT_FORM_WORDS,
  type ContactFormWords,
  type NewsletterSignupFlag,
  type NewsletterSubscribeResult,
  type UiLanguage,
} from '@nessie/schemas'
import {
  contactFormBlock,
  contactFormFields,
  contactFormIsBot,
  contactFormLanguage,
  contactFormManagedChallenge,
  loadContactFormPublicForm,
  readContactFormSubmit,
  recordContactFormSubmission,
} from '@nessie/team-admin'
import { z } from 'zod'

import {
  guardPublicFormSubmit,
  isDisposableAddress,
  publicFormAddress,
  publicFormPage,
  publicFormWithinLimit,
  splitPublicFormChecks,
  type PublicFormHeaders,
  type PublicFormProtectionDeps,
} from '../public-forms/protection.js'

/**
 * A submit to a contact form, from a site, the hosted page or a site posting
 * itself (docs/standards/contact-forms.md → "A submit"). It meets the layers
 * every public form does (`public-forms/protection.ts`), under the contact
 * buckets, and then the form's own fields kind by kind. Every answer is in
 * the form's own language — `NewsletterSubscribeResultSchema`, as a signup
 * form answers — and the route decides only how it is delivered.
 */

export type ContactFormSubmitError = keyof ContactFormWords['errors']

export type ContactFormSubmitOutcome =
  | { email: string; kind: 'accepted'; redirectUrl: string | null }
  | { error: ContactFormSubmitError; field: string | null; kind: 'refused' }

export type ContactFormSubmitAnswer = {
  formId: string | null
  outcome: ContactFormSubmitOutcome
  result: NewsletterSubscribeResult
}

/**
 * What a submit posts: a value per tag, or several for a field posted more
 * than once (`checkboxes`). Anything longer than a message, or more values
 * than a field can offer, is not something a form sends.
 */
const ContactFormSubmitInputSchema = z.record(z.string().max(64), z.union([
  z.string().max(CONTACT_FORM_LIMITS.messageCharacters * 2),
  z.array(z.string().max(CONTACT_FORM_LIMITS.fieldOptionCharacters * 2)).max(CONTACT_FORM_LIMITS.fieldOptions),
]))

/** Nessie's own hosted page, a page with the snippet on it, or a site posting itself with no page to name. */
export const contactFormSource = (headers: PublicFormHeaders, adminOrigin: string) => {
  const page = publicFormPage(headers, adminOrigin)
  return { pageOrigin: page?.host ?? null, source: !page ? 'api' as const : page.hosted ? 'page' as const : 'embed' as const }
}

const refused = (
  formId: string | null, language: UiLanguage, error: ContactFormSubmitError, field: string | null = null,
): ContactFormSubmitAnswer => ({
  formId,
  outcome: { error, field, kind: 'refused' },
  result: { field, msg: CONTACT_FORM_WORDS[language].errors[error], result: 'error' },
})

/**
 * One submit, in the order its layers meet it: the form takes submissions;
 * the honeypot is empty (a filled one is answered as a success and nothing is
 * kept); the limits, the proof of work and the managed challenge; then every
 * field as the form asks it. A ticked marketing box is held to the address's
 * confirmation-email limits; then the submission is kept.
 */
export const submitContactForm = async (
  deps: PublicFormProtectionDeps,
  input: { adminOrigin: string; body: unknown; formId: string | null; headers: PublicFormHeaders; ip: string },
): Promise<ContactFormSubmitAnswer> => {
  const form = input.formId ? await loadContactFormPublicForm(deps.prisma, input.formId) : null
  if (!form) return refused(input.formId, 'en-GB', 'notAccepting')
  const language = contactFormLanguage(form)
  if (contactFormBlock(form)) return refused(form.id, language, 'notAccepting')
  const { checks, fields } = splitPublicFormChecks(input.body)
  const parsed = ContactFormSubmitInputSchema.safeParse(fields)
  if (!parsed.success) return refused(form.id, language, 'failed')
  const typed = parsed.data
  const accepted = (email: string): ContactFormSubmitAnswer => ({
    formId: form.id,
    outcome: { email, kind: 'accepted', redirectUrl: form.redirectUrl },
    result: { field: null, msg: form.successMessage || CONTACT_FORM_WORDS[language].thanks, result: 'success' },
  })
  if (contactFormIsBot(form.id, typed)) {
    const email = typed[CONTACT_FORM_EMAIL_TAG]
    return accepted(typeof email === 'string' ? email.trim() : '')
  }

  const guard = await guardPublicFormSubmit(deps, {
    adminOrigin: input.adminOrigin,
    buckets: { form: 'contactSubmitForm', ip: 'contactSubmitIp', plainIp: 'contactSubmitPlainIp' },
    checks,
    formId: form.id,
    headers: input.headers,
    ip: input.ip,
    managed: contactFormManagedChallenge(form),
  })
  if (!guard.passed) return refused(form.id, language, guard.refusal)

  const reading = readContactFormSubmit(contactFormFields(form), typed)
  if (reading.kind === 'refused') return refused(form.id, language, reading.refusal, reading.field)
  const flags: NewsletterSignupFlag[] = [
    ...(isDisposableAddress(reading.email) ? ['disposable' as const] : []),
    ...(guard.fast ? ['fast' as const] : []),
  ]
  const within = publicFormWithinLimit(deps)
  const address = `address:${reading.email}`
  const recorded = await recordContactFormSubmission(deps.prisma, form, {
    email: reading.email,
    flags,
    ipAddress: form.recordIpAddress ? publicFormAddress(input.ip) : null,
    location: form.recordLocation ? deps.locate(input.ip) : null,
    marketing: reading.marketing,
    values: reading.values,
    ...contactFormSource(input.headers, input.adminOrigin),
  }, async () => await within('contactMarketingAddress', address) && within('contactMarketingAddressDay', address))
  if (recorded === 'tooMany') return refused(form.id, language, 'tooMany')
  return accepted(reading.email)
}
