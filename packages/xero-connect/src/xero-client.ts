import { pinnedFetch, type PinnedFetch, type ResolveHost } from '@nessie/runtime/url-safety'

import {
  assertXeroRequestAllowed,
  isXeroGuid,
  XERO_ACCOUNTING_PATH,
  XERO_API_ORIGIN,
  XERO_CONNECTIONS_PATH,
  type XeroStoredInvoice,
} from './xero-request-policy.js'
import { describeXeroFailure } from './xero-responses.js'

/**
 * The one function that sends a request to Xero (docs/standards/xero.md →
 * "One sender"). It asks `assertXeroRequestAllowed` first, every time, with
 * the body exactly as it will be sent — serialised, then parsed back, so a
 * getter or a `toJSON` cannot show the gate one thing and the wire another —
 * and, for a write that names an existing invoice, that invoice as Xero holds
 * it now, read through this same function. Only then does it dial, through
 * `pinnedFetch`, which never follows a redirect.
 */

/** Test seams beneath the sender. Production passes none. */
export type XeroHttpOptions = {
  resolveHost?: ResolveHost
  fetchImpl?: PinnedFetch
  /** How a short `Retry-After` is waited out. */
  sleep?: (milliseconds: number) => Promise<void>
}

/** Xero refused the connection's access token: HTTP 401, and nothing else. */
export class XeroAuthError extends Error {
  override readonly name = 'XeroAuthError'
  readonly status = 401

  constructor() {
    super('Xero rejected this connection\'s sign-in (HTTP 401).')
  }
}

export const isXeroAuthError = (error: unknown): error is XeroAuthError => error instanceof XeroAuthError

/** The organisation's remaining calls as Xero last reported them during this tool call. */
export type XeroLimits = { minuteRemaining: number | null; dayRemaining: number | null }

/** One tool call's connection: its token, its organisation and what Xero said about limits. */
export type XeroSession = {
  readonly accessToken: string
  /** Null until an organisation is chosen; only the connections list is read without one. */
  readonly tenantId: string | null
  readonly http: XeroHttpOptions
  limits: XeroLimits
}

const BEARER_TOKEN = /^[\x21-\x7e]{1,8192}$/

export const createXeroSession = (input: {
  accessToken: string
  tenantId: string | null
  http?: XeroHttpOptions
}): XeroSession => {
  if (!BEARER_TOKEN.test(input.accessToken)) throw new Error('XERO_ACCESS_TOKEN_MALFORMED')
  if (input.tenantId !== null && !isXeroGuid(input.tenantId)) throw new Error('XERO_TENANT_ID_MALFORMED')
  return {
    accessToken: input.accessToken,
    tenantId: input.tenantId,
    http: input.http ?? {},
    limits: { minuteRemaining: null, dayRemaining: null },
  }
}

export type XeroOutcome =
  | { kind: 'ok'; status: number; data: unknown }
  | { kind: 'throttled'; retryAfterSeconds: number | null; limit: string | null }
  | { kind: 'failed'; status: number; message: string }

export type XeroSendInput = {
  method: string
  url: string
  json?: unknown
  file?: { bytes: Uint8Array; contentType: string }
  idempotencyKey?: string
}

const REQUEST_TIMEOUT_MS = 30_000
/** A `Retry-After` this short is waited out once; anything longer goes back to the model. */
const SHORT_WAIT_SECONDS = 2
const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,128}$/
const MEDIA_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, milliseconds) })

/** An Accounting API address for this session's organisation. */
export const xeroAccountingUrl = (path: string, query: Record<string, string | undefined> = {}): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, value)
  }
  const search = params.toString()
  return `${XERO_API_ORIGIN}${XERO_ACCOUNTING_PATH}${path}${search ? `?${search}` : ''}`
}

const isAccountingUrl = (url: string): boolean => url.startsWith(`${XERO_API_ORIGIN}${XERO_ACCOUNTING_PATH}/`)

const intHeader = (headers: Headers, name: string): number | null => {
  const raw = headers.get(name)
  if (raw === null || !/^\d+$/.test(raw.trim())) return null
  return Number(raw.trim())
}

const exhaustedLimit = (limits: XeroLimits): XeroOutcome | null => {
  if (limits.dayRemaining === 0) return { kind: 'throttled', retryAfterSeconds: null, limit: 'day' }
  if (limits.minuteRemaining === 0) return { kind: 'throttled', retryAfterSeconds: 60, limit: 'minute' }
  return null
}

const ATTACHMENT_WRITE = /^\/api\.xro\/2\.0\/Invoices\/([^/]+)\/Attachments\/[^/]+$/

/** The existing invoices a write names: the one an upload goes to, or every InvoiceID a change carries. */
const invoicesNamedBy = (method: string, url: string, body: unknown): string[] => {
  if ((method !== 'PUT' && method !== 'POST') || !isAccountingUrl(url)) return []
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return []
  }
  const upload = ATTACHMENT_WRITE.exec(path)
  if (upload) return isXeroGuid(upload[1]) ? [upload[1]] : []
  if (path !== `${XERO_ACCOUNTING_PATH}/Invoices` || !isRecord(body) || !Array.isArray(body.Invoices)) return []
  const ids = body.Invoices.flatMap((invoice) =>
    isRecord(invoice) && isXeroGuid(invoice.InvoiceID) ? [invoice.InvoiceID] : [])
  return [...new Set(ids)]
}

type StoredRead =
  | { kind: 'read'; invoices: ReadonlyMap<string, XeroStoredInvoice> }
  | { kind: 'blocked'; outcome: XeroOutcome }

/** Read the named invoices as Xero holds them now, through this same sender. */
const readStoredInvoices = async (session: XeroSession, ids: readonly string[]): Promise<StoredRead> => {
  if (ids.length === 0) return { kind: 'read', invoices: new Map() }
  const read = await sendXeroRequest(session, {
    method: 'GET',
    url: xeroAccountingUrl('/Invoices', { IDs: ids.join(','), page: '1' }),
  })
  if (read.kind !== 'ok') return { kind: 'blocked', outcome: read }
  const listed = isRecord(read.data) && Array.isArray(read.data.Invoices) ? read.data.Invoices : []
  const invoices = new Map<string, XeroStoredInvoice>()
  for (const invoice of listed) {
    if (!isRecord(invoice) || typeof invoice.InvoiceID !== 'string') continue
    invoices.set(invoice.InvoiceID.toLowerCase(), { type: String(invoice.Type), status: String(invoice.Status) })
  }
  return { kind: 'read', invoices }
}

const parseRetryAfter = (headers: Headers): number | null => intHeader(headers, 'retry-after')

const readJson = async (response: Response): Promise<unknown> => {
  const text = await response.text().catch(() => '')
  if (text.length === 0) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

const requestHeaders = (session: XeroSession, input: XeroSendInput, json: boolean): Record<string, string> => {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${session.accessToken}`,
  }
  if (session.tenantId && isAccountingUrl(input.url)) headers['xero-tenant-id'] = session.tenantId
  if (json) headers['Content-Type'] = 'application/json'
  if (input.file) {
    headers['Content-Type'] = MEDIA_TYPE.test(input.file.contentType)
      ? input.file.contentType
      : 'application/octet-stream'
  }
  if (input.idempotencyKey !== undefined) {
    if (!IDEMPOTENCY_KEY.test(input.idempotencyKey)) throw new Error('XERO_IDEMPOTENCY_KEY_MALFORMED')
    headers['Idempotency-Key'] = input.idempotencyKey
  }
  return headers
}

/**
 * Send one request to Xero, or refuse it. A 401 throws `XeroAuthError` (the
 * caller's rejected-credential recovery); a 429 comes back `throttled` with
 * Xero's `Retry-After`; any other failure comes back as one short sentence
 * built from Xero's own validation messages, never headers or a raw body.
 */
export const sendXeroRequest = async (session: XeroSession, input: XeroSendInput): Promise<XeroOutcome> => {
  if (input.json !== undefined && input.file !== undefined) throw new Error('XERO_REQUEST_HAS_TWO_BODIES')
  if (isAccountingUrl(input.url) && !session.tenantId) {
    return { kind: 'failed', status: 0, message: 'No Xero organisation is chosen for this connection yet.' }
  }
  const exhausted = exhaustedLimit(session.limits)
  if (exhausted) return exhausted
  const text = input.json === undefined ? undefined : JSON.stringify(input.json)
  const body: unknown = text === undefined ? input.file?.bytes : JSON.parse(text)
  const stored = await readStoredInvoices(session, invoicesNamedBy(input.method, input.url, body))
  if (stored.kind === 'blocked') return stored.outcome

  assertXeroRequestAllowed(input.method, input.url, body, stored.invoices)

  const headers = requestHeaders(session, input, text !== undefined)
  for (let attempt = 1; ; attempt += 1) {
    let response: Response
    try {
      response = await pinnedFetch(
        input.url,
        {
          method: input.method,
          headers,
          body: text ?? input.file?.bytes,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
        { resolveHost: session.http.resolveHost, fetchImpl: session.http.fetchImpl },
      )
    } catch {
      return { kind: 'failed', status: 0, message: 'Xero could not be reached. Try again shortly.' }
    }
    session.limits = {
      minuteRemaining: intHeader(response.headers, 'x-minlimit-remaining') ?? session.limits.minuteRemaining,
      dayRemaining: intHeader(response.headers, 'x-daylimit-remaining') ?? session.limits.dayRemaining,
    }
    if (response.status === 401) throw new XeroAuthError()
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfter(response.headers)
      if (attempt === 1 && retryAfterSeconds !== null && retryAfterSeconds <= SHORT_WAIT_SECONDS) {
        await (session.http.sleep ?? wait)(retryAfterSeconds * 1000)
        continue
      }
      return { kind: 'throttled', retryAfterSeconds, limit: response.headers.get('x-rate-limit-problem') }
    }
    const data = await readJson(response)
    if (response.status >= 200 && response.status < 300) return { kind: 'ok', status: response.status, data }
    return { kind: 'failed', status: response.status, message: describeXeroFailure(response.status, data) }
  }
}

export type XeroConnection = { tenantId: string; tenantName: string; tenantType: string }

/**
 * The organisations a sign-in authorised (`GET /connections`). Read by the
 * connect flow after the token exchange; it needs no organisation of its own.
 */
export const listXeroConnections = async (input: {
  accessToken: string
  http?: XeroHttpOptions
}): Promise<{ kind: 'listed'; connections: XeroConnection[] } | Exclude<XeroOutcome, { kind: 'ok' }>> => {
  const session = createXeroSession({ accessToken: input.accessToken, tenantId: null, http: input.http })
  const outcome = await sendXeroRequest(session, { method: 'GET', url: `${XERO_API_ORIGIN}${XERO_CONNECTIONS_PATH}` })
  if (outcome.kind !== 'ok') return outcome
  const rows = Array.isArray(outcome.data) ? outcome.data : []
  const connections = rows.flatMap((row) => {
    if (!isRecord(row) || typeof row.tenantId !== 'string') return []
    const tenantId = row.tenantId.toLowerCase()
    if (!isXeroGuid(tenantId)) return []
    return [{
      tenantId,
      tenantName: typeof row.tenantName === 'string' ? row.tenantName : tenantId,
      tenantType: typeof row.tenantType === 'string' ? row.tenantType : 'ORGANISATION',
    }]
  })
  return { kind: 'listed', connections }
}
