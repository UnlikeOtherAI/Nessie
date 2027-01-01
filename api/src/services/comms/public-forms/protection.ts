import type { NessieConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'
import type { PublicFormLocation } from '@nessie/schemas'
import type { PublicFormManagedChallenge } from '@nessie/team-admin'
import { isDisposableEmailDomain } from 'disposable-email-domains-js'
import { getDomain } from 'tldts'

import { rateLimitForRules, type RateLimitBucketName } from '../../rate-limit-rules.js'
import type { RateLimiter } from '../../rate-limit.js'
import { canonicalizeIpIdentity } from '../../rate-limit-identity.js'
import { PUBLIC_FORM_FAST_MS, spendPublicFormSolution } from './challenge.js'
import { MANAGED_CHALLENGE_FIELDS, verifyManagedChallenge, type ManagedChallengeFetch } from './managed-challenge.js'

/**
 * The layers every public form's submit meets, whichever kind of form it is
 * (docs/standards/newsletter-signup-forms.md → "Keeping the forms clean";
 * docs/standards/contact-forms.md). A signup form and a contact form call the
 * same functions with buckets of their own, so a flood of one never spends
 * the other's limits and neither restates a rule.
 */

export type PublicFormHeaders = { origin?: string | undefined; referer?: string | undefined }

export type PublicFormProtectionDeps = {
  /** What the proof of work is signed with: the API's own auth secret. */
  authSecret: string
  /** Tests answer for Turnstile and hCaptcha here. */
  fetchImpl?: ManagedChallengeFetch
  /** Roughly where an address is, at once and without failing (`city-database.ts`); asked only by a form that records it. */
  locate: (ip: string) => PublicFormLocation
  prisma: PrismaClient
  rateLimiter: RateLimiter
  /** The team's managed-challenge secret, unsealed from its reference; null when it is gone. */
  resolveSecret: (ref: string) => Promise<string | null>
  rules: NessieConfig['api']['rateLimit']
}

/**
 * The page a request says it came from: its host, and whether it is the
 * admin's own hosted page. Null when no web page said where it was.
 */
export const publicFormPage = (
  headers: PublicFormHeaders,
  adminOrigin: string,
): { hosted: boolean; host: string } | null => {
  for (const said of [headers.origin, headers.referer]) {
    if (!said) continue
    try {
      const page = new URL(said)
      if (page.protocol !== 'http:' && page.protocol !== 'https:') continue
      return { hosted: page.origin === adminOrigin, host: page.host }
    } catch { /* A sandboxed page says `null`; it is a page nobody can name. */ }
  }
  return null
}

/**
 * The website a public request says it came from, as the snippet runs there:
 * the `Origin`, else the `Referer`'s origin. Nessie's own hosted page and the
 * admin's preview are not a website the form is on, and in production neither
 * is a page with no web origin or a developer's localhost.
 */
export const publicFormInstallOrigin = (
  headers: PublicFormHeaders,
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

/** The submit's checks — the proof of work and a managed challenge's token — apart from the form's own fields. */
export const splitPublicFormChecks = (body: unknown): { checks: Record<string, string>; fields: unknown } => {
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

/** Whether `identity` is still inside the bucket's limit; it counts the try. Fails open, as the limiter does. */
export const publicFormWithinLimit = (deps: Pick<PublicFormProtectionDeps, 'rateLimiter' | 'rules'>) =>
  async (name: RateLimitBucketName, identity: string): Promise<boolean> => {
    const { bucket, rule } = rateLimitForRules(deps.rules, name)
    return !(await deps.rateLimiter.check(bucket, rule, identity)).limited
  }

/** A form kind's own buckets: a place with a solved challenge, a place without one, and the form. */
/** The sender's address as a form that records it keeps it: an IPv4 address the socket wrote as IPv6 reads as IPv4. */
export const publicFormAddress = (ip: string): string => ip.replace(/^::ffff:(?=\d+\.)/i, '')

export type PublicFormBuckets = { form: RateLimitBucketName; ip: RateLimitBucketName; plainIp: RateLimitBucketName }

export type PublicFormGuard = { fast: boolean; passed: true } | { passed: false; refusal: 'challenge' | 'tooMany' }

/**
 * The place and the form are within their limits — tighter for a post with no
 * solved challenge, which is the plain form with no script; the proof of
 * work, when posted, is genuine, unspent and not too quick; the team's
 * managed challenge, when the form asks it, passed. A place over its limit
 * does not spend the form's, and a challenge never lifts either.
 */
export const guardPublicFormSubmit = async (
  deps: PublicFormProtectionDeps,
  input: {
    adminOrigin: string
    buckets: PublicFormBuckets
    checks: Readonly<Record<string, string>>
    formId: string
    headers: PublicFormHeaders
    ip: string
    managed: PublicFormManagedChallenge | null
  },
): Promise<PublicFormGuard> => {
  const within = publicFormWithinLimit(deps)
  const altcha = input.checks.altcha
  const place = `ip:${canonicalizeIpIdentity(input.ip)}`
  if (!await within(altcha === undefined ? input.buckets.plainIp : input.buckets.ip, place)
    || !await within(input.buckets.form, `form:${input.formId}`)) {
    return { passed: false, refusal: 'tooMany' }
  }
  let fast = false
  if (altcha !== undefined) {
    const spent = await spendPublicFormSolution(deps.prisma, {
      altcha, authSecret: deps.authSecret, formId: input.formId,
    })
    if (!spent.spent) return { passed: false, refusal: 'challenge' }
    fast = spent.elapsedMs < PUBLIC_FORM_FAST_MS
  } else if (input.managed) {
    // A form that asks for a managed challenge is never offered to a post that skipped the script.
    return { passed: false, refusal: 'challenge' }
  }
  if (input.managed) {
    const secret = await deps.resolveSecret(input.managed.secretRef)
    const passed = secret !== null && await verifyManagedChallenge({
      originHost: input.headers.origin ? publicFormPage(input.headers, input.adminOrigin)?.host ?? null : null,
      provider: input.managed.provider,
      remoteIp: input.ip,
      secret,
      siteKey: input.managed.siteKey,
      token: input.checks[MANAGED_CHALLENGE_FIELDS[input.managed.provider]],
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    })
    if (!passed) return { passed: false, refusal: 'challenge' }
  }
  return { fast, passed: true }
}
