import type { NessieConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'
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

import { isDisposableEmailDomain } from 'disposable-email-domains-js'
import { getDomain } from 'tldts'

import { rateLimitForRules, type RateLimitBucketName } from '../../../routes/auth-rate-limit.js'
import type { RateLimiter } from '../../rate-limit.js'
import { canonicalizeIpIdentity } from '../../rate-limit-identity.js'
import { PUBLIC_FORM_FAST_MS, spendPublicFormSolution } from './form-challenge.js'
import { MANAGED_CHALLENGE_FIELDS, verifyManagedChallenge, type ManagedChallengeFetch } from './managed-challenge.js'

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
  /** What the proof of work is signed with: the API's own auth secret. */
  authSecret: string
  /** Tests answer for Turnstile and hCaptcha here. */
  fetchImpl?: ManagedChallengeFetch
  prisma: PrismaClient
  rateLimiter: RateLimiter
  /** The team's managed-challenge secret, unsealed from its reference; null when it is gone. */
  resolveSecret: (ref: string) => Promise<string | null>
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
 * The website a public request says it came from, as the snippet runs there:
 * the `Origin`, else the `Referer`'s origin. Nessie's own hosted page and the
 * admin's preview are not a website the form is on, and in production neither
 * is a page with no web origin or a developer's localhost.
 */
export const newsletterInstallOrigin = (
  headers: { origin?: string | undefined; referer?: string | undefined },
  adminOrigin: string,
  production: boolean,
): string | null => {
  for (const said of [headers.origin, headers.referer]) {
    if (!said) continue
    let page: URL
    try {
      page = new URL(said)
    } catch {
      continue
    }
    // An origin a URL cannot carry (`null`, as an extension's page has) names no place to show.
    if (page.origin === 'null' || page.origin === adminOrigin) return null
    if (production && page.protocol !== 'http:' && page.protocol !== 'https:') return null
    if (production && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(page.hostname)) return null
    return page.origin
  }
  return null
}

/** A provider's token and an ALTCHA payload are a few kilobytes at most. */
const CHECK_FIELD_CHARACTERS = 8_192

/** The fields a submit carries for its checks, not for the form: read before the form's own schema. */
const CHECK_FIELDS = new Set(['altcha', ...Object.values(MANAGED_CHALLENGE_FIELDS)])

const splitChecks = (body: unknown): { checks: Record<string, string>; fields: unknown } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { checks: {}, fields: body ?? {} }
  const checks: Record<string, string> = {}
  const fields: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(body)) {
    if (!CHECK_FIELDS.has(key)) fields[key] = value
    else if (typeof value === 'string' && value.length <= CHECK_FIELD_CHARACTERS) checks[key] = value
  }
  return { checks, fields }
}

/** A throwaway address, by its registrable domain, so a subdomain of one is one too. */
export const isDisposableAddress = (email: string): boolean => {
  const domain = email.slice(email.lastIndexOf('@') + 1)
  const registrable = getDomain(domain)
  return isDisposableEmailDomain(domain) || (registrable !== null && isDisposableEmailDomain(registrable))
}

/**
 * One submit, in the order its layers meet it (docs/standards/newsletter.md
 * → "Keeping the forms clean"): the form takes signups; the honeypot is empty
 * (a filled one is answered as a success and nothing is kept); the place and
 * the form are within their limits — tighter for a post with no solved
 * challenge, which is the plain form with no script; the proof of work, when
 * posted, is genuine, unspent and not too quick; the team's managed
 * challenge, when the form asks it, passed; the address is one a mail server
 * takes; every field is filled as the form asks. Then the address's one row.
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
  const { checks, fields } = splitChecks(input.body)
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

  const limit = async (name: RateLimitBucketName, identity: string): Promise<boolean> => {
    const { bucket, rule } = rateLimitForRules(deps.rules, name)
    return !(await deps.rateLimiter.check(bucket, rule, identity)).limited
  }
  const altcha = checks.altcha
  const place = `ip:${canonicalizeIpIdentity(input.ip)}`
  // A place that is over its limit does not spend the form's; a challenge never lifts either.
  if (!await limit(altcha === undefined ? 'newsletterSubscribePlainIp' : 'newsletterSubscribeIp', place)
    || !await limit('newsletterSubscribeForm', `form:${form.id}`)) {
    return refused(form.id, language, 'tooMany')
  }

  const managed = newsletterSignupFormManagedChallenge(form)
  let fast = false
  if (altcha !== undefined) {
    const spent = await spendPublicFormSolution(deps.prisma, { altcha, authSecret: deps.authSecret, formId: form.id })
    if (!spent.spent) return refused(form.id, language, 'challenge')
    fast = spent.elapsedMs < PUBLIC_FORM_FAST_MS
  } else if (managed) {
    // A form that asks for a managed challenge is never offered to a post that skipped the script.
    return refused(form.id, language, 'challenge')
  }
  const page = newsletterSubscribePage(input.headers, input.adminOrigin)
  if (managed) {
    const secret = await deps.resolveSecret(managed.secretRef)
    const passed = secret !== null && await verifyManagedChallenge({
      originHost: input.headers.origin ? page.pageOrigin : null,
      provider: managed.provider,
      remoteIp: input.ip,
      secret,
      siteKey: managed.siteKey,
      token: checks[MANAGED_CHALLENGE_FIELDS[managed.provider]],
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    })
    if (!passed) return refused(form.id, language, 'challenge')
  }

  const reading = readNewsletterSubscribe(newsletterSignupFormFields(form), typed)
  if (reading.kind === 'refused') return refused(form.id, language, reading.refusal, reading.field)
  const flags: NewsletterSignupFlag[] = [
    ...(isDisposableAddress(reading.email) ? ['disposable' as const] : []),
    ...(fast ? ['fast' as const] : []),
  ]
  const address = `address:${reading.email}`
  const recorded = await recordNewsletterSignup(deps.prisma, form, {
    email: reading.email, flags, values: reading.values, ...page,
  }, async () => await limit('newsletterSignupAddress', address) && limit('newsletterSignupAddressDay', address))
  if (recorded === 'bounced') return refused(form.id, language, 'email', NEWSLETTER_SIGNUP_EMAIL_TAG)
  if (recorded === 'tooMany') return refused(form.id, language, 'tooMany')
  return accepted(recorded === 'already', reading.email)
}
