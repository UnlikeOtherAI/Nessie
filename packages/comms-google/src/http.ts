import { GmailApiError } from './errors.js'

/**
 * A minimal fetch shape the connector depends on, so the package needs no DOM
 * lib and tests can inject a stub without a real network. Matches the subset of
 * the WHATWG `fetch` contract the Gmail client actually uses.
 */
export type FetchResponse = {
  body?: {
    getReader: () => {
      cancel?: () => Promise<void>
      read: () => Promise<{ done: boolean; value?: Uint8Array }>
    }
  } | null
  headers?: { get: (name: string) => string | null }
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    /** Cancels the request and any unread response body. */
    signal?: AbortSignal
  },
) => Promise<FetchResponse>

/**
 * Google host endpoints — fixed, never derived from caller or model input.
 *
 * `NESSIE_GOOGLE_API_BASE_URL` lets a deployment point the Gmail/Calendar reads
 * at a local stand-in, which is how the end-to-end harness exercises the draft
 * card without a real mailbox. It is operator env in exactly the same class as
 * `NESSIE_MODEL_BASE_URL`, read once at module load so no request can redirect
 * itself, and unset in production.
 */
const apiRoot = (): string =>
  (process.env.NESSIE_GOOGLE_API_BASE_URL ?? '').replace(/\/$/, '')

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
export const GMAIL_API_BASE = apiRoot()
  ? `${apiRoot()}/gmail/v1/users/me`
  : 'https://gmail.googleapis.com/gmail/v1/users/me'
export const CALENDAR_API_BASE = apiRoot()
  ? `${apiRoot()}/calendar/v3`
  : 'https://www.googleapis.com/calendar/v3'
export const DRIVE_API_BASE = apiRoot()
  ? `${apiRoot()}/drive/v3`
  : 'https://www.googleapis.com/drive/v3'
export const DOCS_API_BASE = apiRoot()
  ? `${apiRoot()}/docs/v1`
  : 'https://docs.googleapis.com/v1'
export const SHEETS_API_BASE = apiRoot()
  ? `${apiRoot()}/sheets/v4`
  : 'https://sheets.googleapis.com/v4'
export const SLIDES_API_BASE = apiRoot()
  ? `${apiRoot()}/slides/v1`
  : 'https://slides.googleapis.com/v1'

/**
 * Google reuses 403 for two unrelated things: "you are going too fast" and
 * "this token does not carry the scope for that call". Only the first is worth
 * a retry. Treating the whole status as transient — as this did until the
 * capability work — meant a scope error looped until the job died, so a missing
 * scope could never surface as the in-chat request to grant it.
 */
const RETRYABLE_403_REASONS = new Set([
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'dailyLimitExceeded',
  'quotaExceeded',
  'backendError',
])

/** Google's machine reasons for "this token lacks the required scope". */
const SCOPE_REASONS = new Set([
  'insufficientPermissions',
  'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
  'insufficientScope',
])

/** Google's machine reasons for "Gmail is not enabled on this account" (HTTP 400). */
const MAIL_SERVICE_UNAVAILABLE_REASONS = new Set([
  'failedPrecondition',
  'FAILED_PRECONDITION',
])

const isRetryableStatus = (status: number, reason: string | undefined): boolean => {
  if (status === 429 || status >= 500) {
    return true
  }
  // Unknown 403 reasons stay fatal: a retry loop on a permission error costs a
  // queue slot and hides the cause, while a fatal classification surfaces it.
  return status === 403 && reason !== undefined && RETRYABLE_403_REASONS.has(reason)
}

export const isScopeReason = (
  status: number,
  reason: string | undefined,
): boolean => status === 403 && reason !== undefined && SCOPE_REASONS.has(reason)

export const isMailServiceUnavailableReason = (
  status: number,
  reason: string | undefined,
): boolean =>
  status === 400 && reason !== undefined && MAIL_SERVICE_UNAVAILABLE_REASONS.has(reason)

const isGmailApiUrl = (input: string): boolean =>
  input === GMAIL_API_BASE || input.startsWith(`${GMAIL_API_BASE}/`)

/**
 * Google's structured machine reason, distinct from the human `message`:
 * `error.errors[].reason` on the classic Gmail shape, `error.status` on the
 * newer one. Classification reads this; never the prose message.
 */
const readErrorCode = (payload: unknown): string | undefined => {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) {
    return undefined
  }
  const err = (payload as { error: unknown }).error
  if (!err || typeof err !== 'object') {
    return undefined
  }
  const errors = (err as { errors?: unknown }).errors
  if (Array.isArray(errors)) {
    for (const entry of errors) {
      if (entry && typeof entry === 'object' && 'reason' in entry) {
        const reason = (entry as { reason: unknown }).reason
        if (typeof reason === 'string' && reason.length > 0) {
          return reason
        }
      }
    }
  }
  // The newer shape (Docs, Sheets, Slides, Meet) carries the machine reason in
  // a `google.rpc.ErrorInfo` detail; `status` alone is only the gRPC class
  // (`PERMISSION_DENIED` covers both a missing scope and a disabled API).
  const details = (err as { details?: unknown }).details
  if (Array.isArray(details)) {
    for (const detail of details) {
      if (!detail || typeof detail !== 'object') continue
      const { reason } = detail as { '@type'?: unknown; reason?: unknown }
      if ((detail as { '@type'?: unknown })['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo'
        && typeof reason === 'string' && reason.length > 0) {
        return reason
      }
    }
  }
  const status = (err as { status?: unknown }).status
  return typeof status === 'string' && status.length > 0 ? status : undefined
}

const readErrorReason = (payload: unknown): string | undefined => {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const err = (payload as { error: unknown }).error
    if (typeof err === 'string') {
      return err
    }
    if (err && typeof err === 'object' && 'message' in err) {
      const message = (err as { message: unknown }).message
      if (typeof message === 'string') {
        return message
      }
    }
  }
  return undefined
}

/** A response that outgrew its caller's bound: it was cut off while streaming, before parsing. */
export class GoogleResponseTooLargeError extends Error {
  constructor(operation: string, maxBytes: number) {
    super(`[comms-google] ${operation} response exceeds ${maxBytes} bytes`)
    this.name = 'GoogleResponseTooLargeError'
  }
}

const responseLimitError = (operation: string, maxBytes: number): Error =>
  new GoogleResponseTooLargeError(operation, maxBytes)

/** Read at most `maxBytes`; production fetch responses are stopped mid-stream. */
const readBoundedText = async (
  response: FetchResponse,
  operation: string,
  maxBytes: number,
): Promise<{ bytes: number; text: string }> => {
  const contentLength = Number(response.headers?.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw responseLimitError(operation, maxBytes)
  }
  const reader = response.body?.getReader()
  if (!reader) {
    // Injected test transports expose only text(); real WHATWG fetch responses
    // always take the streaming lane above.
    const text = await response.text()
    const bytes = Buffer.byteLength(text)
    if (bytes > maxBytes) throw responseLimitError(operation, maxBytes)
    return { bytes, text }
  }
  const chunks: Buffer[] = []
  let bytes = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    if (!chunk.value) continue
    bytes += chunk.value.byteLength
    if (bytes > maxBytes) {
      await reader.cancel?.()
      throw responseLimitError(operation, maxBytes)
    }
    chunks.push(Buffer.from(chunk.value))
  }
  return { bytes, text: Buffer.concat(chunks, bytes).toString('utf8') }
}

/**
 * Issue one request and parse JSON, converting any non-2xx into a classified
 * {@link GmailApiError}. `notFoundOk` lets a caller (history.list) handle 404
 * itself instead of throwing.
 */
export const requestJson = async (
  fetchImpl: FetchLike,
  operation: string,
  input: string,
  init: {
    method?: string
    headers?: Record<string, string>
    body?: string
    /** Bound a provider response before parsing it into our process. */
    maxResponseBytes?: number
    notFoundOk?: boolean
    signal?: AbortSignal
  } = {},
): Promise<{ status: number; body: unknown; responseBytes?: number }> => {
  const response = await fetchImpl(input, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    ...(init.signal ? { signal: init.signal } : {}),
  })
  if (response.ok) {
    if (init.maxResponseBytes === undefined) {
      const body = await response.json()
      return { status: response.status, body }
    }
    const bounded = await readBoundedText(response, operation, init.maxResponseBytes)
    let body: unknown
    try {
      body = JSON.parse(bounded.text)
    } catch {
      throw new Error(`[comms-google] ${operation} returned invalid JSON`)
    }
    return { status: response.status, body, responseBytes: bounded.bytes }
  }
  if (init.notFoundOk && response.status === 404) {
    return { status: 404, body: undefined }
  }
  throw await classifiedError(response, operation, init.maxResponseBytes, input)
}

/** A non-2xx response as a classified {@link GmailApiError}, read from Google's machine reason. */
const classifiedError = async (
  response: FetchResponse,
  operation: string,
  maxResponseBytes: number | undefined,
  input: string,
): Promise<GmailApiError> => {
  let reason: string | undefined
  let code: string | undefined
  try {
    const payload = maxResponseBytes === undefined
      ? await response.json()
      : JSON.parse((await readBoundedText(response, operation, maxResponseBytes)).text)
    reason = readErrorReason(payload)
    code = readErrorCode(payload)
  } catch (error) {
    if (error instanceof GoogleResponseTooLargeError) throw error
    reason = undefined
    code = undefined
  }
  return new GmailApiError({
    status: response.status,
    retryable: isRetryableStatus(response.status, code),
    operation,
    reason,
    code,
    scopeMissing: isScopeReason(response.status, code),
    mailServiceUnavailable:
      isGmailApiUrl(input) && isMailServiceUnavailableReason(response.status, code),
  })
}

/** Error bodies are small JSON; a larger one is not worth reading into the process. */
const ERROR_BODY_MAX_BYTES = 64 * 1024

/**
 * Issue one request whose answer is bytes, not JSON — a file download or an
 * export. At most `maxBytes` enter the process: with `overflow: 'truncate'` the
 * stream is stopped at the bound and the prefix is returned marked
 * `truncated`; with `overflow: 'refuse'` the call throws
 * {@link GoogleResponseTooLargeError}, so a file is never stored cut short.
 */
export const requestBytes = async (
  fetchImpl: FetchLike,
  operation: string,
  input: string,
  init: { headers: Record<string, string>; maxBytes: number; overflow: 'refuse' | 'truncate' },
): Promise<{ bytes: Buffer; truncated: boolean }> => {
  const response = await fetchImpl(input, { headers: init.headers })
  if (!response.ok) throw await classifiedError(response, operation, ERROR_BODY_MAX_BYTES, input)
  const contentLength = Number(response.headers?.get('content-length'))
  if (init.overflow === 'refuse' && Number.isFinite(contentLength) && contentLength > init.maxBytes) {
    throw responseLimitError(operation, init.maxBytes)
  }
  const reader = response.body?.getReader()
  const chunks: Buffer[] = []
  let bytes = 0
  let truncated = false
  if (!reader) {
    // Injected test transports expose only text(); real fetch takes the stream below.
    const whole = Buffer.from(await response.text())
    chunks.push(whole)
    bytes = whole.byteLength
  } else {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (!chunk.value) continue
      chunks.push(Buffer.from(chunk.value))
      bytes += chunk.value.byteLength
      if (bytes > init.maxBytes) {
        await reader.cancel?.()
        break
      }
    }
  }
  if (bytes > init.maxBytes) {
    if (init.overflow === 'refuse') throw responseLimitError(operation, init.maxBytes)
    truncated = true
  }
  const whole = Buffer.concat(chunks, bytes)
  return { bytes: truncated ? whole.subarray(0, init.maxBytes) : whole, truncated }
}

/** Form-url-encode a token/revoke body without pulling in a URLSearchParams dep. */
export const encodeForm = (fields: Record<string, string>): string =>
  Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
