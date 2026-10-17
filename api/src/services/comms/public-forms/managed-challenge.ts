import { randomUUID } from 'node:crypto'

import { safeFetch } from '@nessie/runtime'
import type { NewsletterChallengeProvider } from '@nessie/schemas'

/**
 * A team's own managed challenge on its forms (docs/standards/newsletter.md →
 * "Keeping the forms clean"): the token the provider's widget put in the form,
 * checked with the provider under the team's own secret. The two addresses
 * are fixed and the call goes through the pinned egress transport; no answer
 * in five seconds is a refusal, never a pass.
 */

const SITEVERIFY: Record<NewsletterChallengeProvider, string> = {
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
}

/** The form field each provider's widget writes its token into. */
export const MANAGED_CHALLENGE_FIELDS: Record<NewsletterChallengeProvider, string> = {
  hcaptcha: 'h-captcha-response',
  turnstile: 'cf-turnstile-response',
}

const SITEVERIFY_TIMEOUT_MS = 5_000

export type ManagedChallengeFetch = typeof safeFetch

export const verifyManagedChallenge = async (input: {
  /** The page the form was on, as the browser said; Turnstile's answer must name the same host. */
  originHost: string | null
  provider: NewsletterChallengeProvider
  remoteIp: string
  secret: string
  siteKey: string
  token: string | undefined
  fetchImpl?: ManagedChallengeFetch
}): Promise<boolean> => {
  if (!input.token) return false
  const body = new URLSearchParams({ remoteip: input.remoteIp, response: input.token, secret: input.secret })
  // Turnstile replays the first answer for a retried request; hCaptcha checks the token was issued for this key.
  if (input.provider === 'turnstile') body.set('idempotency_key', randomUUID())
  else body.set('sitekey', input.siteKey)
  try {
    const response = await (input.fetchImpl ?? safeFetch)(SITEVERIFY[input.provider], {
      body: body.toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      method: 'POST',
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    }, { maxRedirects: 0 })
    if (!response.ok) return false
    const answer: unknown = await response.json()
    if (!answer || typeof answer !== 'object' || (answer as { success?: unknown }).success !== true) return false
    const hostname = (answer as { hostname?: unknown }).hostname
    return input.provider !== 'turnstile' || !input.originHost || hostname === input.originHost
  } catch {
    return false
  }
}
