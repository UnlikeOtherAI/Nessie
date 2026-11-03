import type { UoaAssuranceResolver } from './uoa-assurance-custody.js'
import crypto from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

import { recordRequestTiming } from './request-timing.js'
import { safeFetch, type PinnedFetch, type ResolveHost } from './url-safety.js'

const REQUEST_TIMEOUT_MS = 10_000
const MAX_READ_ATTEMPTS = 3
const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504])
const TRANSIENT_TRANSPORT_CODES = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET',
])
const PUBLIC_CODES = new Set([
  'CONFIG_FETCH_FAILED', 'ACCESS_DENIED', 'INVALID_TOKEN', 'SUBJECT_REVOKED',
  'SUBJECT_ASSERTION_INVALID', 'SSO_TEAM_REAUTH_REQUIRED', 'INTERACTION_REQUIRED',
])
const AUTHORIZATION_REFUSAL_CODES = new Set([...PUBLIC_CODES].filter(code => code !== 'CONFIG_FETCH_FAILED'))

/** Diagnostic facts only; no upstream message, body, header or identity is retained. */
export type UoaAuthorityFailure = {
  kind: 'http' | 'transport' | 'deadline' | 'malformed_response'
  statusCode?: number
  publicCode?: string
}

export const sanitizeUoaAuthorityFailure = (value: unknown): UoaAuthorityFailure | undefined => {
  if (!value || typeof value !== 'object') return undefined
  const row = value as Record<string, unknown>
  if (!['http', 'transport', 'deadline', 'malformed_response'].includes(String(row.kind))) return undefined
  return {
    kind: row.kind as UoaAuthorityFailure['kind'],
    ...(Number.isInteger(row.statusCode) && Number(row.statusCode) >= 100 && Number(row.statusCode) <= 599
      ? { statusCode: Number(row.statusCode) } : {}),
    ...(typeof row.publicCode === 'string' && PUBLIC_CODES.has(row.publicCode) ? { publicCode: row.publicCode } : {}),
  }
}

/** Settings needed by the signed product-to-UOA organisation API boundary. */
export type UoaOrgRequestSettings = {
  authBaseUrl: string
  clientSecret: string
  configUrl: string
  sourceDomain: string
}

export type UoaOrgRequestDeps = {
  assuranceResolver?: UoaAssuranceResolver
  fetchImpl?: PinnedFetch
  resolveHost?: ResolveHost
  subjectAssertion?: string
  /** Clock and pacing belong to this request, including deterministic transport fixtures. */
  now?: () => number
  wait?: (delayMs: number, signal: AbortSignal) => Promise<void>
}

export type UoaOrgRequestInit = {
  body?: unknown
  /** An earlier caller deadline can shorten, but never extend, the ten-second request budget. */
  deadlineAt?: number
  /** Domain-only OAuth endpoints do not accept the org API's config discovery query. */
  includeConfigUrl?: boolean
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  query?: Record<string, string>
}

export class UoaOrgRequestUnavailableError extends Error {
  readonly authorityFailure?: UoaAuthorityFailure
  constructor(message: string, failure?: UoaAuthorityFailure) {
    super(message)
    this.name = 'UoaOrgRequestUnavailableError'
    this.authorityFailure = sanitizeUoaAuthorityFailure(failure)
  }
}

export class UoaOrgRequestRejectedError extends Error {
  readonly authorityFailure: UoaAuthorityFailure
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly upstreamCode?: string,
  ) {
    super(message)
    this.name = 'UoaOrgRequestRejectedError'
    this.authorityFailure = sanitizeUoaAuthorityFailure({ kind: 'http', statusCode,
      publicCode: upstreamCode })!
  }
}

const deadlineError = (): UoaOrgRequestUnavailableError =>
  new UoaOrgRequestUnavailableError('[uoa] the org API request deadline expired', { kind: 'deadline' })

const transientTransport = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const row = error as { code?: unknown; cause?: { code?: unknown } }
  return [row.code, row.cause?.code].some(code => typeof code === 'string' && TRANSIENT_TRANSPORT_CODES.has(code))
}

/** Race DNS, response bodies and injected transports as well as the socket against the same deadline. */
const withinDeadline = async <T>(work: Promise<T>, signal: AbortSignal): Promise<T> => {
  if (signal.aborted) throw deadlineError()
  let abort!: () => void
  const expired = new Promise<never>((_resolve, reject) => {
    abort = () => reject(deadlineError())
    signal.addEventListener('abort', abort, { once: true })
  })
  try { return await Promise.race([work, expired]) }
  finally { signal.removeEventListener('abort', abort) }
}

const retryAfterMs = (response: Response, now: number): number => {
  const header = response.headers.get('retry-after')
  if (!header) return 0
  if (/^\d+(?:\.\d+)?$/.test(header.trim())) return Number(header) * 1_000
  const date = Date.parse(header)
  return Number.isFinite(date) ? Math.max(0, date - now) : 0
}

/** Definitive authentication refusals stay denied even when their HTTP status is 400. */
export const isUoaAuthorizationUnavailableRejection = (
  error: { statusCode: number; upstreamCode?: string },
): boolean => [408, 429].includes(error.statusCode) || error.statusCode === 400
  && (!error.upstreamCode || error.upstreamCode === 'CONFIG_FETCH_FAILED')

const clientHash = (settings: UoaOrgRequestSettings): string =>
  crypto.createHash('sha256')
    .update(settings.sourceDomain + settings.clientSecret)
    .digest('hex')

const urlFor = (
  settings: UoaOrgRequestSettings,
  path: string,
  query: Record<string, string> = {},
  includeConfigUrl = true,
): URL => {
  const url = new URL(`${settings.authBaseUrl.replace(/\/$/, '')}${path}`)
  url.searchParams.set('domain', settings.sourceDomain)
  if (includeConfigUrl) url.searchParams.set('config_url', settings.configUrl)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  return url
}

/**
 * A pinned UOA call. Only GET retries explicitly transient failures, at most
 * three attempts within one ten-second deadline. No cached authority is used.
 * Its duration is added to the current HTTP request's `Server-Timing`.
 */
export const requestUoaOrganization = async (
  settings: UoaOrgRequestSettings,
  path: string,
  init: UoaOrgRequestInit = { method: 'GET' },
  deps: UoaOrgRequestDeps = {},
): Promise<unknown> => {
  const startedAt = performance.now()
  try {
    return await sendUoaOrganizationRequest(settings, path, init, deps)
  } finally {
    recordRequestTiming('uoa', startedAt)
  }
}

const sendUoaOrganizationRequest = async (
  settings: UoaOrgRequestSettings,
  path: string,
  init: UoaOrgRequestInit,
  deps: UoaOrgRequestDeps,
): Promise<unknown> => {
  const now = deps.now ?? Date.now
  const deadlineAt = Math.min(now() + REQUEST_TIMEOUT_MS, init.deadlineAt ?? Infinity)
  if (deadlineAt <= now()) throw deadlineError()
  const signal = AbortSignal.timeout(Math.max(1, Math.ceil(deadlineAt - now())))
  const pause = deps.wait ?? ((ms, currentSignal) => wait(ms, undefined, { signal: currentSignal }))
  const mayRetry = init.method === 'GET'
  const request = () => safeFetch(urlFor(settings, path, init.query, init.includeConfigUrl), {
      method: init.method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${clientHash(settings)}`,
        ...(deps.subjectAssertion
          ? { 'X-UOA-Subject-Assertion': deps.subjectAssertion }
          : {}),
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal,
    }, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.resolveHost ? { resolveHost: deps.resolveHost } : {}),
      maxRedirects: 0,
    })
  for (let attempt = 1; ; attempt += 1) {
    if (signal.aborted || now() >= deadlineAt) throw deadlineError()
    let response: Response | undefined
    let failure: UoaOrgRequestUnavailableError | UoaOrgRequestRejectedError
    let retryable = false
    try {
      response = await withinDeadline(request(), signal)
    } catch (error) {
      if (signal.aborted || now() >= deadlineAt) throw deadlineError()
      failure = new UoaOrgRequestUnavailableError('[uoa] the org API is temporarily unavailable', { kind: 'transport' })
      retryable = transientTransport(error)
    }

    if (response?.ok) {
      let text: string
      try { text = await withinDeadline(response.text(), signal) }
      catch { throw signal.aborted || now() >= deadlineAt ? deadlineError()
        : new UoaOrgRequestUnavailableError('[uoa] the org API response was interrupted', { kind: 'transport' }) }
      if (signal.aborted || now() >= deadlineAt) throw deadlineError()
      if (text.trim().length === 0) return null
      try { return JSON.parse(text) }
      catch { throw new UoaOrgRequestUnavailableError('[uoa] the org API returned a malformed body',
        { kind: 'malformed_response', statusCode: response.status }) }
    }
    if (response) {
      let upstreamCode: string | undefined
      try {
        const body = JSON.parse(await withinDeadline(response.text(), signal)) as { code?: unknown }
        upstreamCode = typeof body.code === 'string' ? body.code.trim() || undefined : undefined
      } catch {
        // A refusal is still a refusal when its body is unreadable.
      }
      failure = response.status >= 400 && response.status < 500
        ? new UoaOrgRequestRejectedError(`[uoa] the org API refused the request (${response.status})`,
          response.status, upstreamCode)
        : new UoaOrgRequestUnavailableError(`[uoa] the org API returned ${response.status}`,
          { kind: 'http', statusCode: response.status, publicCode: upstreamCode })
      retryable = TRANSIENT_HTTP_STATUSES.has(response.status)
        && (!upstreamCode || !AUTHORIZATION_REFUSAL_CODES.has(upstreamCode))
    }

    if (!mayRetry || !retryable || attempt >= MAX_READ_ATTEMPTS) throw failure!
    if (signal.aborted || now() >= deadlineAt) throw deadlineError()
    const delayMs = Math.max(100 * 2 ** (attempt - 1), response ? retryAfterMs(response, now()) : 0)
    if (signal.aborted || delayMs >= deadlineAt - now()) throw failure!
    try { await withinDeadline(pause(delayMs, signal), signal) }
    catch { throw deadlineError() }
  }
}
