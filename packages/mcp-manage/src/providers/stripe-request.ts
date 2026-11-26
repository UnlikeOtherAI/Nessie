import type { FirstPartyCall } from '../first-party-providers.js'
import { readProviderJson } from './first-party-http.js'

export const stripeVersion = '2026-11-18.endive'

export function stripeKeyMode(credential: string): 'test' | 'live' | null {
  const mode = /^rk_(test|live)_[a-zA-Z0-9]+$/.exec(credential)?.[1]
  return mode === 'test' || mode === 'live' ? mode : null
}

export type StripeRequest = {
  method: 'GET' | 'POST' | 'DELETE'
  url: string
  body?: unknown
  bodyFormat?: 'form' | 'json'
  multipart?: FormData
  pdfSlice?: { offset: number; length: number }
  idempotencyKey?: string
}

/** Enforce the mode of the freshly resolved key before either Stripe destination receives a request. */
export async function stripeRequest(c: FirstPartyCall, input: StripeRequest) {
  const mode = stripeKeyMode(c.accessToken)
  if (!mode) return { success: false, output: 'Connect Stripe API with a restricted sandbox or live API key.' }
  if (input.method !== 'GET' && mode !== 'test') {
    return { success: false, output: 'Stripe live connections have read-only access. Use a sandbox key for changes.' }
  }
  const { idempotencyKey, ...request } = input
  const headers = { 'Stripe-Version': stripeVersion, ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) }
  let accessToken = c.accessToken
  // Stripe's high-throughput API requires a short-lived meter event session issued for this account.
  if (input.url.startsWith('https://meter-events.stripe.com/')) {
    const session = await readProviderJson({ provider: 'Stripe', url: 'https://api.stripe.com/v2/billing/meter_event_session',
      method: 'POST', body: {}, accessToken, headers: { 'Stripe-Version': stripeVersion }, http: c.http })
    if (!session.success) return session
    const authentication = (JSON.parse(session.output) as { authentication_token?: unknown })?.authentication_token
    if (typeof authentication !== 'string') return { success: false, output: 'Stripe could not open a meter event session.' }
    accessToken = authentication
  }
  return readProviderJson({ ...request, provider: 'Stripe', accessToken, headers, http: c.http })
}
