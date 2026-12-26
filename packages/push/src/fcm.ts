/**
 * FCM sender (HTTP v1 API).
 *
 * Exchanges a service-account JWT for an OAuth access token (cached until
 * ~expiry), POSTs the message, and classifies the response into a
 * {@link PushResult} (including dead-token detection).
 */
import { buildServiceAccountJwt } from './jwt.js'
import { pushFailure, PushProviderConfigurationError } from './provider-faults.js'
import type { FetchLike } from './transport.js'
import type {
  FcmCredentials,
  FcmDataMessage,
  PushFailure,
  PushPayload,
  PushResult,
  PushTarget,
} from './types.js'

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token'

/** Refresh the access token this many ms before its stated expiry. */
const TOKEN_EXPIRY_SKEW_MS = 60 * 1000
const REQUEST_TIMEOUT_MS = 10_000

const CREDENTIAL_ERRORS = new Set([
  'UNAUTHENTICATED', 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH', 'THIRD_PARTY_AUTH_ERROR',
])
const PROVIDER_ERRORS = new Set(['INTERNAL', 'UNAVAILABLE', 'DEADLINE_EXCEEDED'])
const SAFE_ERROR_STATUSES = new Set([
  ...CREDENTIAL_ERRORS, ...PROVIDER_ERRORS, 'UNREGISTERED', 'INVALID_ARGUMENT',
  'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED', 'NOT_FOUND',
])

class TokenExchangeError extends Error {
  constructor(message: string, readonly failure: PushFailure) {
    super(message)
  }
}

interface ServiceAccount {
  projectId: string
  clientEmail: string
  privateKey: string
  tokenUri: string
}

interface CachedToken {
  accessToken: string
  expiresAtMs: number
}

// The token exchange and message POST are credentialed and must never be
// replayed cross-origin: `redirect: 'manual'` surfaces any 3xx to the caller,
// which classifies it as a failed send rather than following it.
const defaultFetch: FetchLike = (url, init) =>
  fetch(url, { ...init, redirect: 'manual' }).then((res) => ({
    status: res.status,
    text: () => res.text(),
  }))

/** Parse + validate the service-account JSON into the fields we need. */
export const parseServiceAccount = (json: string): ServiceAccount => {
  let parsed: Record<string, unknown> | null
  try {
    parsed = JSON.parse(json) as Record<string, unknown> | null
  } catch {
    throw new Error('FCM service-account JSON could not be parsed')
  }
  const projectId = parsed?.project_id
  const clientEmail = parsed?.client_email
  const privateKey = parsed?.private_key
  const tokenUri = parsed?.token_uri
  if (typeof projectId !== 'string' || !projectId) {
    throw new Error('FCM service-account JSON is missing "project_id"')
  }
  if (typeof clientEmail !== 'string' || !clientEmail) {
    throw new Error('FCM service-account JSON is missing "client_email"')
  }
  if (typeof privateKey !== 'string' || !privateKey) {
    throw new Error('FCM service-account JSON is missing "private_key"')
  }
  return {
    projectId,
    clientEmail,
    privateKey,
    tokenUri: typeof tokenUri === 'string' && tokenUri ? tokenUri : DEFAULT_TOKEN_URI,
  }
}

/** Build the FCM v1 message body for a payload + token. */
export const buildFcmBody = (token: string, payload: PushPayload): string => {
  const title = payload.subtitle
    ? `${payload.title} · ${payload.subtitle}`
    : payload.title
  const message: Record<string, unknown> = {
    token,
    notification: { title, body: payload.body },
  }
  if (payload.data !== undefined) message.data = payload.data
  const android: Record<string, unknown> = {}
  const apns: Record<string, unknown> = {}
  const apnsPayload: Record<string, unknown> = {}
  const aps: Record<string, unknown> = {}
  if (payload.collapseId !== undefined) {
    android.collapse_key = payload.collapseId
    apns.headers = { 'apns-collapse-id': payload.collapseId }
  }
  if (payload.priority === 'high') {
    android.priority = 'high'
  }
  if (payload.category !== undefined) {
    android.notification = {
      ...(android.notification as Record<string, unknown> | undefined),
      channel_id: payload.category,
    }
    aps.category = payload.category
  }
  if (payload.badge !== undefined) {
    android.notification = {
      ...(android.notification as Record<string, unknown> | undefined),
      notification_count: payload.badge,
    }
    aps.badge = payload.badge
  }
  if (Object.keys(aps).length > 0) apnsPayload.aps = aps
  // FCM forwards this as APNs userInfo. Expo on iOS reads remote `body` into
  // NotificationContent.data, while Android consumes message.data above.
  if (payload.data !== undefined) apnsPayload.body = payload.data
  if (Object.keys(apnsPayload).length > 0) apns.payload = apnsPayload
  if (Object.keys(android).length > 0) message.android = android
  if (Object.keys(apns).length > 0) message.apns = apns
  return JSON.stringify({ message })
}

/** Build the FCM v1 body of a data-only message: the app wakes and decides what to show. */
export const buildFcmDataBody = (token: string, message: FcmDataMessage): string => JSON.stringify({
  message: {
    token,
    data: message.data,
    android: { priority: 'high', collapse_key: message.collapseKey, ttl: `${message.ttlSeconds}s` },
  },
})

type FcmErrorDetail = { '@type'?: string; errorCode?: string; fieldViolations?: Array<{ field?: string }> }

const classifyFcmResponse = (status: number, body: string): { failure: PushFailure; error: string } => {
  let code: string | undefined
  let hasViolations = false
  let hasPayloadViolation = false
  try {
    const parsed = JSON.parse(body) as {
      error?: { status?: string; details?: FcmErrorDetail[] }
    }
    code = parsed?.error?.status
    const details = parsed?.error?.details
    if (Array.isArray(details)) {
      const providerCode = details.find((detail) =>
        detail?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError')?.errorCode
      if (providerCode && SAFE_ERROR_STATUSES.has(providerCode)) code = providerCode
      const violations = details
        .filter((detail) => detail?.['@type'] === 'type.googleapis.com/google.rpc.BadRequest')
        .flatMap((detail) => Array.isArray(detail.fieldViolations) ? detail.fieldViolations : [])
        .map((item) => item?.field)
        .filter((field) => typeof field === 'string' && field.length > 0)
      hasViolations = violations.length > 0
      hasPayloadViolation = violations.some((field) => field !== 'message.token')
    }
  } catch {
    // A non-JSON response is still classifiable by its HTTP status.
  }
  const error = code && SAFE_ERROR_STATUSES.has(code) ? code : `FCM request failed with status ${status}`
  if (status >= 500 || PROVIDER_ERRORS.has(error)) return { failure: 'provider', error }
  if (status === 429 || error === 'RESOURCE_EXHAUSTED' || error === 'QUOTA_EXCEEDED') {
    return { failure: 'throttled', error }
  }
  if (status === 401 || status === 403 || CREDENTIAL_ERRORS.has(error)) return { failure: 'credentials', error }
  if (error === 'UNREGISTERED') return { failure: 'dead_token', error }
  if (error === 'INVALID_ARGUMENT') {
    const failure = hasPayloadViolation ? 'payload' : hasViolations ? 'dead_token' : 'rejected'
    return { failure, error }
  }
  if (status === 400 || status === 413) return { failure: 'payload', error }
  return { failure: 'rejected', error }
}

const parseMessageId = (body: string): string | undefined => {
  if (!body) return undefined
  try {
    const parsed = JSON.parse(body) as { name?: unknown }
    return typeof parsed.name === 'string' ? parsed.name : undefined
  } catch {
    return undefined
  }
}

/**
 * Stateful FCM client: caches the OAuth access token across sends. Bind it to
 * one service account.
 */
export class FcmClient {
  private readonly account: ServiceAccount
  private cachedToken: CachedToken | null = null

  constructor(
    creds: FcmCredentials,
    private readonly fetchImpl: FetchLike = defaultFetch,
    private readonly now: () => number = Date.now,
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
  ) {
    try {
      this.account = parseServiceAccount(creds.serviceAccountJson)
    } catch (error) {
      if (!(error instanceof Error)) throw error
      throw new PushProviderConfigurationError('fcm', error.message)
    }
  }

  private async post(url: string, headers: Record<string, string>, body: string) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error('FCM request timed out')
        controller.abort(error)
        reject(error)
      }, this.requestTimeoutMs)
    })
    try {
      const response = this.fetchImpl(url, { method: 'POST', headers, body, signal: controller.signal })
        .then(async (result) => ({ status: result.status, body: await result.text() }))
      return await Promise.race([response, deadline])
    } finally {
      clearTimeout(timer)
    }
  }

  private async accessToken(): Promise<string> {
    const current = this.now()
    if (this.cachedToken && current < this.cachedToken.expiresAtMs - TOKEN_EXPIRY_SKEW_MS) {
      return this.cachedToken.accessToken
    }
    let assertion: string
    try {
      assertion = buildServiceAccountJwt(
        this.account.privateKey,
        this.account.clientEmail,
        this.account.tokenUri,
        FCM_SCOPE,
        Math.floor(current / 1000),
      )
    } catch {
      throw new TokenExchangeError('FCM signing failed', 'credentials')
    }
    const { status, body } = await this.post(
      this.account.tokenUri,
      { 'content-type': 'application/x-www-form-urlencoded' },
      new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    )
    if (status !== 200) {
      const failure = status >= 500 ? 'provider' : status === 429 ? 'throttled'
        : [400, 401, 403].includes(status) ? 'credentials' : 'rejected'
      throw new TokenExchangeError(`FCM token exchange failed (${status})`, failure)
    }
    let parsed: { access_token?: unknown; expires_in?: unknown } | null
    try {
      parsed = JSON.parse(body) as typeof parsed
    } catch {
      throw new TokenExchangeError('FCM token exchange returned invalid JSON', 'provider')
    }
    if (typeof parsed?.access_token !== 'string' || !parsed.access_token) {
      throw new TokenExchangeError('FCM token exchange response had no access token', 'provider')
    }
    const expiresInSeconds = typeof parsed.expires_in === 'number' ? parsed.expires_in : 3600
    this.cachedToken = {
      accessToken: parsed.access_token,
      expiresAtMs: current + expiresInSeconds * 1000,
    }
    return parsed.access_token
  }

  send(target: PushTarget, payload: PushPayload): Promise<PushResult> {
    return this.deliver(() => buildFcmBody(target.token, payload))
  }

  /** Send a message the Android app handles itself, also while it is not open. */
  sendData(target: PushTarget, message: FcmDataMessage): Promise<PushResult> {
    return this.deliver(() => buildFcmDataBody(target.token, message))
  }

  private async deliver(encode: () => string): Promise<PushResult> {
    let accessToken: string
    try {
      accessToken = await this.accessToken()
    } catch (cause) {
      return cause instanceof TokenExchangeError
        ? pushFailure('fcm', cause.failure, 0, cause.message)
        : pushFailure('fcm', 'transport', 0, 'FCM token exchange transport failed')
    }

    const url = `https://fcm.googleapis.com/v1/projects/${this.account.projectId}/messages:send`
    let requestBody: string
    try {
      requestBody = encode()
    } catch {
      return pushFailure('fcm', 'payload', 0, 'FCM payload could not be encoded')
    }
    let status: number
    let body: string
    try {
      ({ status, body } = await this.post(url, {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      }, requestBody))
    } catch {
      return pushFailure('fcm', 'transport', 0, 'FCM transport failed')
    }

    if (status === 200) {
      return { ok: true, status, deadToken: false, messageId: parseMessageId(body) }
    }
    const { failure, error } = classifyFcmResponse(status, body)
    return pushFailure('fcm', failure, status, error)
  }
}

/**
 * One-shot FCM send. Builds a client and sends a single message. Callers should
 * pass an SSRF-safe `fetchImpl`: the service-account `token_uri` is
 * attacker-controllable and the default global fetch validates no URL.
 */
export const sendFcm = (
  creds: FcmCredentials,
  target: PushTarget,
  payload: PushPayload,
  fetchImpl?: FetchLike,
): Promise<PushResult> => new FcmClient(creds, fetchImpl).send(target, payload)

/** One-shot data message, like {@link sendFcm} and with the same `fetchImpl` rule. */
export const sendFcmData = (
  creds: FcmCredentials,
  target: PushTarget,
  message: FcmDataMessage,
  fetchImpl?: FetchLike,
): Promise<PushResult> => new FcmClient(creds, fetchImpl).sendData(target, message)
