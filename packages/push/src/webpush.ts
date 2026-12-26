/**
 * Web Push sender — RFC 8030 delivery with RFC 8291 encryption + RFC 8292 VAPID.
 *
 * Mirrors the FCM sender's shape (injectable fetch transport, one-shot helper +
 * reusable client, `PushResult` with dead-subscription detection). Unlike the
 * native senders the request body is BINARY (the encrypted blob), so this module
 * uses its own binary-capable transport rather than the string `FetchLike`.
 */
import { type KeyObject } from 'node:crypto'
import { pushFailure, PushProviderConfigurationError, reportPushProviderFault } from './provider-faults.js'
import { buildVapidAuthHeader, loadVapidPrivateKey, assertValidVapidSubject } from './vapid.js'
import { encryptWebPushPayload } from './webpush-crypto.js'
import type { PushPayload, PushResult, WebPushCredentials, WebPushTarget } from './types.js'

/** Minimal binary-body HTTP transport, injectable for tests. */
export interface WebPushFetchResponse {
  status: number
  text(): Promise<string>
}

export type WebPushFetch = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body: Buffer
  },
) => Promise<WebPushFetchResponse>

/** Per-send delivery options (RFC 8030 headers). */
export interface WebPushSendOptions {
  /** Seconds the push service should retain the message if the UA is offline. */
  ttlSeconds?: number
  /** RFC 8030 §5.3 urgency hint. */
  urgency?: 'very-low' | 'low' | 'normal' | 'high'
}

const DEFAULT_TTL_SECONDS = 24 * 60 * 60
const FAILURE_WINDOW_MS = 60_000
const OUTAGE_THRESHOLD = 3

// Callers may construct a client per delivery, so count across client instances.
let outage: { since: number; count: number } | undefined
const recordUnavailable = (now: number): void => {
  outage = outage && now - outage.since < FAILURE_WINDOW_MS
    ? { since: outage.since, count: outage.count + 1 }
    : { since: now, count: 1 }
  if (outage.count >= OUTAGE_THRESHOLD) reportPushProviderFault('webpush', 'provider_outage')
}

// A push delivery POST must never be replayed cross-origin: `redirect: 'manual'`
// surfaces any 3xx to the caller, which classifies non-2xx as a failed delivery.
const defaultFetch: WebPushFetch = (url, init) =>
  fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then((res) => ({
    status: res.status,
    text: async () => {
      await res.body?.cancel().catch(() => undefined)
      return ''
    },
  }))

/**
 * Reusable Web Push client. The VAPID private key is parsed once and reused
 * across sends; a per-endpoint JWT is minted on each send (its `aud` is the
 * endpoint origin, so it cannot be shared across push services).
 */
export class WebPushClient {
  private readonly key: KeyObject

  constructor(
    private readonly creds: WebPushCredentials,
    private readonly fetchImpl: WebPushFetch = defaultFetch,
    private readonly now: () => number = Date.now,
  ) {
    try {
      assertValidVapidSubject(creds.subject)
      this.key = loadVapidPrivateKey(creds)
    } catch {
      throw new PushProviderConfigurationError('webpush', 'vapid_configuration_invalid')
    }
  }

  async send(
    target: WebPushTarget,
    payload: PushPayload,
    options: WebPushSendOptions = {},
  ): Promise<PushResult> {
    const ttl = options.ttlSeconds ?? DEFAULT_TTL_SECONDS
    let endpoint: URL
    try {
      endpoint = new URL(target.endpoint)
    } catch {
      return pushFailure('webpush', 'rejected', 0, 'invalid_subscription')
    }
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      return pushFailure('webpush', 'rejected', 0, 'endpoint_refused')
    }

    let body: Buffer
    try {
      body = encryptWebPushPayload({
        payload: Buffer.from(JSON.stringify(payload), 'utf8'),
        uaPublicKey: Buffer.from(target.p256dh, 'base64url'),
        authSecret: Buffer.from(target.auth, 'base64url'),
      })
    } catch {
      return pushFailure('webpush', 'rejected', 0, 'encryption_failed')
    }

    let authorization: string
    try {
      authorization = buildVapidAuthHeader(this.key, this.creds, endpoint.origin, Math.floor(this.now() / 1000))
    } catch {
      return pushFailure('webpush', 'credentials', 0, 'vapid_signing_failed')
    }
    const headers = {
      authorization,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: String(ttl),
      urgency: options.urgency ?? 'normal',
    }

    let status: number
    try {
      const response = await this.fetchImpl(target.endpoint, { method: 'POST', headers, body })
      status = response.status
      await response.text()
    } catch (cause) {
      // The injected pinned transport exposes safety refusals by error name.
      if (cause instanceof Error && cause.name === 'UrlSafetyError') {
        return pushFailure('webpush', 'rejected', 0, 'endpoint_refused')
      }
      recordUnavailable(Date.now())
      return pushFailure('webpush', 'transport', 0, 'transport_failed')
    }

    // 201 Created (and, defensively, any 2xx) means accepted.
    if (status >= 200 && status < 300) {
      outage = undefined
      return { ok: true, status, deadToken: false }
    }

    // 404 Not Found / 410 Gone → the subscription is permanently invalid.
    if (status === 404 || status === 410) return pushFailure('webpush', 'dead_token', status, 'subscription_expired')
    if (status === 401 || status === 403) return pushFailure('webpush', 'credentials', status, 'vapid_rejected')
    if (status >= 500) {
      recordUnavailable(Date.now())
      return pushFailure('webpush', 'provider', status, 'provider_unavailable')
    }
    if (status === 429) return pushFailure('webpush', 'throttled', status, 'rate_limited')
    return pushFailure('webpush', 'rejected', status, 'request_rejected')
  }
}

/** One-shot convenience: send a single Web Push message and return the result. */
export const sendWebPush = async (
  creds: WebPushCredentials,
  target: WebPushTarget,
  payload: PushPayload,
  options?: WebPushSendOptions,
): Promise<PushResult> => {
  let client: WebPushClient
  try {
    client = new WebPushClient(creds)
  } catch {
    // The constructor already reports the configuration fault.
    return { ok: false, status: 0, deadToken: false, failure: 'credentials', error: 'vapid_configuration_invalid' }
  }
  return client.send(target, payload, options)
}
