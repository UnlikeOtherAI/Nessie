import type { NessieConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'
import {
  NEWSLETTER_SIGNUP_EMAIL_TAG,
  NEWSLETTER_SIGNUP_WORDS,
  NewsletterSubscribeInputSchema,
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
  newsletterSignupIsBot,
  readNewsletterSubscribe,
  recordNewsletterSignup,
} from '@nessie/team-admin'

import { rateLimitForRules, type RateLimitBucketName } from '../../../routes/auth-rate-limit.js'
import type { RateLimiter } from '../../rate-limit.js'
import { canonicalizeIpIdentity } from '../../rate-limit-identity.js'

/**
 * A submit to a signup form, from a site or the hosted page
 * (docs/standards/newsletter.md → "Signup forms" → "A submit"). Every answer
 * is in the form's own language and says what a person can act on; the
 * route decides only how it is delivered — JSON, JSONP or a redirect.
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

export type NewsletterSubscribeDeps = {
  prisma: PrismaClient
  rateLimiter: RateLimiter
  rules: NessieConfig['api']['rateLimit']
}

/** Where the submit came from: the admin's own hosted page, or a site with the snippet on it. */
export const newsletterSubscribePage = (
  headers: { origin?: string | undefined; referer?: string | undefined },
  adminOrigin: string,
): { pageOrigin: string | null; source: NewsletterSignupSource } => {
  for (const said of [headers.origin, headers.referer]) {
    if (!said) continue
    try {
      const page = new URL(said)
      if (page.protocol !== 'http:' && page.protocol !== 'https:') continue
      return { pageOrigin: page.host, source: page.origin === adminOrigin ? 'hosted' : 'embed' }
    } catch { /* A sandboxed page says `null`; it is a page nobody can name. */ }
  }
  return { pageOrigin: null, source: 'embed' }
}

const refused = (
  formId: string | null, language: UiLanguage, error: NewsletterSubscribeError, field: string | null = null,
): NewsletterSubscribeAnswer => ({
  formId,
  outcome: { error, field, kind: 'refused' },
  result: { field, msg: NEWSLETTER_SIGNUP_WORDS[language].errors[error], result: 'error' },
})

/**
 * One submit, in the plan's order: the form takes signups; the honeypot is
 * empty (a filled one is answered as a success and nothing is kept); the
 * place and the form are within their limits; the address is one a mail
 * server takes; every field is filled as the form asks. Then the address's
 * one row: a new signup, the same one again, or somebody already in.
 */
export const subscribeToNewsletterForm = async (
  deps: NewsletterSubscribeDeps,
  input: {
    adminOrigin: string
    body: unknown
    formId: string | null
    headers: { origin?: string | undefined; referer?: string | undefined }
    ip: string
  },
): Promise<NewsletterSubscribeAnswer> => {
  const form = input.formId ? await loadNewsletterSignupPublicForm(deps.prisma, input.formId) : null
  if (!form) return refused(input.formId, 'en-GB', 'notAccepting')
  const language = newsletterSignupFormLanguage(form)
  const words = NEWSLETTER_SIGNUP_WORDS[language]
  if (newsletterSignupFormBlock(form)) return refused(form.id, language, 'notAccepting')
  const parsed = NewsletterSubscribeInputSchema.safeParse(input.body ?? {})
  if (!parsed.success) return refused(form.id, language, 'failed')
  const typed = parsed.data
  const accepted = (already: boolean, email: string): NewsletterSubscribeAnswer => ({
    formId: form.id,
    outcome: { already, email, kind: 'accepted' },
    result: { field: null, msg: already ? words.alreadySubscribed : form.successMessage || words.almostFinished, result: 'success' },
  })
  if (newsletterSignupIsBot(form.id, typed)) return accepted(false, (typed[NEWSLETTER_SIGNUP_EMAIL_TAG] ?? '').trim())

  const limit = async (name: RateLimitBucketName, identity: string): Promise<boolean> => {
    const { bucket, rule } = rateLimitForRules(deps.rules, name)
    return !(await deps.rateLimiter.check(bucket, rule, identity)).limited
  }
  // A place that is over its limit does not spend the form's.
  if (!await limit('newsletterSubscribeIp', `ip:${canonicalizeIpIdentity(input.ip)}`)
    || !await limit('newsletterSubscribeForm', `form:${form.id}`)) {
    return refused(form.id, language, 'tooMany')
  }

  const reading = readNewsletterSubscribe(newsletterSignupFormFields(form), typed)
  if (reading.kind === 'refused') return refused(form.id, language, reading.refusal, reading.field)
  const recorded = await recordNewsletterSignup(deps.prisma, form, {
    email: reading.email,
    values: reading.values,
    ...newsletterSubscribePage(input.headers, input.adminOrigin),
  }, () => limit('newsletterSignupAddress', `address:${reading.email}`))
  if (recorded === 'bounced') return refused(form.id, language, 'email', NEWSLETTER_SIGNUP_EMAIL_TAG)
  if (recorded === 'tooMany') return refused(form.id, language, 'tooMany')
  return accepted(recorded === 'already', reading.email)
}
