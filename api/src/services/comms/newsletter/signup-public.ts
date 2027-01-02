import {
  NEWSLETTER_SIGNUP_EMAIL_TAG,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSubscribeInputSchema,
  type NewsletterSignupFlag,
  type NewsletterSignupSource,
  type NewsletterSignupWords,
  type NewsletterSubscribeResult,
  type UiLanguage,
} from '@nessie/schemas'
import {
  loadNewsletterSignupPublicForm,
  newsletterSignupFormBlock,
  newsletterSignupFormFields,
  newsletterSignupFormLanguage,
  newsletterSignupFormManagedChallenge,
  newsletterSignupIsBot,
  readNewsletterSubscribe,
  recordNewsletterSignup,
} from '@nessie/team-admin'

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
 * A submit to a signup form, from a site or the hosted page
 * (docs/standards/newsletter-signup-forms.md → "A submit"). Every answer
 * is in the form's own language and says what a person can act on; the
 * route decides only how it is delivered — JSON, JSONP or a redirect. The
 * layers that keep the form clean are every public form's
 * (`public-forms/protection.ts`), under the signup buckets.
 */

export type NewsletterSubscribeError = keyof NewsletterSignupWords['errors']

/** What a submit came to, for the route to answer in its own way. */
export type NewsletterSubscribeOutcome =
  | { already: boolean; email: string; kind: 'accepted' }
  | { error: NewsletterSubscribeError; field: string | null; kind: 'refused' }

export type NewsletterSubscribeAnswer = {
  /** The form's id when the request named one, for the redirects. */
  formId: string | null
  outcome: NewsletterSubscribeOutcome
  result: NewsletterSubscribeResult
}

export type NewsletterSubscribeDeps = PublicFormProtectionDeps

/** Where the submit came from: the admin's own hosted page, or a site with the snippet on it. */
export const newsletterSubscribePage = (
  headers: PublicFormHeaders,
  adminOrigin: string,
): { pageOrigin: string | null; source: NewsletterSignupSource } => {
  const page = publicFormPage(headers, adminOrigin)
  return page ? { pageOrigin: page.host, source: page.hosted ? 'hosted' : 'embed' } : { pageOrigin: null, source: 'embed' }
}

const refused = (
  formId: string | null, language: UiLanguage, error: NewsletterSubscribeError, field: string | null = null,
): NewsletterSubscribeAnswer => ({
  formId,
  outcome: { error, field, kind: 'refused' },
  result: { field, msg: NEWSLETTER_SIGNUP_WORDS[language].errors[error], result: 'error' },
})

/**
 * One submit, in the order its layers meet it (docs/standards/newsletter.md
 * → "Keeping the forms clean"): the form takes signups; the honeypot is empty
 * (a filled one is answered as a success and nothing is kept); the limits,
 * the proof of work and the managed challenge (`guardPublicFormSubmit`); the
 * address is one a mail server takes; every field is filled as the form
 * asks. Then the address's one row.
 */
export const subscribeToNewsletterForm = async (
  deps: NewsletterSubscribeDeps,
  input: {
    adminOrigin: string
    body: unknown
    formId: string | null
    headers: PublicFormHeaders
    ip: string
  },
): Promise<NewsletterSubscribeAnswer> => {
  const form = input.formId ? await loadNewsletterSignupPublicForm(deps.prisma, input.formId) : null
  if (!form) return refused(input.formId, 'en-GB', 'notAccepting')
  const language = newsletterSignupFormLanguage(form)
  const words = NEWSLETTER_SIGNUP_WORDS[language]
  if (newsletterSignupFormBlock(form)) return refused(form.id, language, 'notAccepting')
  const { checks, fields } = splitPublicFormChecks(input.body)
  const parsed = NewsletterSubscribeInputSchema.safeParse(fields)
  if (!parsed.success) return refused(form.id, language, 'failed')
  const typed = parsed.data
  const accepted = (already: boolean, email: string): NewsletterSubscribeAnswer => ({
    formId: form.id,
    outcome: { already, email, kind: 'accepted' },
    result: {
      field: null, msg: already ? words.alreadySubscribed : form.successMessage || words.almostFinished, result: 'success',
    },
  })
  if (newsletterSignupIsBot(form.id, typed)) return accepted(false, (typed[NEWSLETTER_SIGNUP_EMAIL_TAG] ?? '').trim())

  const guard = await guardPublicFormSubmit(deps, {
    adminOrigin: input.adminOrigin,
    buckets: { form: 'newsletterSubscribeForm', ip: 'newsletterSubscribeIp', plainIp: 'newsletterSubscribePlainIp' },
    checks,
    formId: form.id,
    headers: input.headers,
    ip: input.ip,
    managed: newsletterSignupFormManagedChallenge(form),
  })
  if (!guard.passed) return refused(form.id, language, guard.refusal)

  const reading = readNewsletterSubscribe(newsletterSignupFormFields(form), typed)
  if (reading.kind === 'refused') return refused(form.id, language, reading.refusal, reading.field)
  const flags: NewsletterSignupFlag[] = [
    ...(isDisposableAddress(reading.email) ? ['disposable' as const] : []),
    ...(guard.fast ? ['fast' as const] : []),
  ]
  const within = publicFormWithinLimit(deps)
  const address = `address:${reading.email}`
  const recorded = await recordNewsletterSignup(deps.prisma, form, {
    email: reading.email,
    flags,
    ipAddress: form.recordIpAddress ? publicFormAddress(input.ip) : null,
    location: form.recordLocation ? deps.locate(input.ip) : null,
    values: reading.values,
    ...newsletterSubscribePage(input.headers, input.adminOrigin),
  }, async () => await within('newsletterSignupAddress', address) && within('newsletterSignupAddressDay', address))
  if (recorded === 'bounced') return refused(form.id, language, 'email', NEWSLETTER_SIGNUP_EMAIL_TAG)
  if (recorded === 'tooMany') return refused(form.id, language, 'tooMany')
  return accepted(recorded === 'already', reading.email)
}
