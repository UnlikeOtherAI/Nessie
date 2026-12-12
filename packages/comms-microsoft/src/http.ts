import { MicrosoftApiError } from './errors.js'

/** Minimal injected fetch shape, deliberately independent from global fetch. */
export type FetchResponse = {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
  /**
   * The body as bytes, refusing a body over `maxBytes`. Only a transport that
   * downloads files or mail attachments supplies it.
   */
  bytes?: (maxBytes: number) => Promise<Uint8Array>
}

export type FetchLike<B extends string | ArrayBuffer = string | ArrayBuffer> = (
  input: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: B
    signal?: AbortSignal
  },
) => Promise<FetchResponse>

export const MICROSOFT_TOKEN_URL =
  'https://login.microsoftonline.com/common/oauth2/v2.0/token'
export const MICROSOFT_GRAPH_BASE = 'https://graph.microsoft.com/v1.0'

const BLOCKED_CODES = new Set([
  'Authorization_RequestDenied',
  'ErrorAccessDenied',
  'accessDenied',
  'insufficientPrivileges',
  'consent_required',
  'authorization_required',
])

const REAUTH_CODES = new Set([
  'InvalidAuthenticationToken',
  'invalid_token',
])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const readErrorCode = (payload: unknown): string | undefined => {
  if (!isRecord(payload)) return undefined
  if (typeof payload.error === 'string' && payload.error.length > 0) {
    return payload.error
  }
  if (!isRecord(payload.error)) return undefined
  const error = payload.error
  if (typeof error.code === 'string' && error.code.length > 0) {
    return error.code
  }
  if (isRecord(error.innerError) && typeof error.innerError.code === 'string') {
    return error.innerError.code
  }
  return undefined
}

const isRetryableStatus = (status: number): boolean =>
  status === 408 || status === 429 || status >= 500

/**
 * Graph emits opaque next/delta links. They are persisted verbatim but may be
 * followed only when they still resolve to the fixed public Graph host.
 */
export const assertGraphPageUrl = (value: string): string => {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('[comms-microsoft] Graph returned an invalid page URL')
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'graph.microsoft.com'
    || url.port !== ''
    || url.username !== ''
    || url.password !== ''
    || url.hash !== ''
    || !url.pathname.startsWith('/v1.0/')
  ) {
    throw new Error('[comms-microsoft] Graph returned an unsafe page URL')
  }
  return url.toString()
}

export const requestResponse = async <B extends string | ArrayBuffer = string>(
  fetchImpl: FetchLike<B>,
  operation: string,
  input: string,
  init: {
    method?: string
    headers?: Record<string, string>
    body?: B
    signal?: AbortSignal
    goneOk?: boolean
    notFoundOk?: boolean
  } = {},
): Promise<FetchResponse> => {
  const response = await fetchImpl(input, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    ...(init.signal ? { signal: init.signal } : {}),
  })
  if (response.ok || (init.goneOk && response.status === 410) || (init.notFoundOk && response.status === 404)) {
    return response
  }
  let code: string | undefined
  try {
    code = readErrorCode(await response.json())
  } catch {
    code = undefined
  }
  const needsReauthorization = response.status === 401
    || (code !== undefined && REAUTH_CODES.has(code))
  throw new MicrosoftApiError({
    operation,
    status: response.status,
    code,
    retryable: !needsReauthorization && isRetryableStatus(response.status),
    needsReauthorization,
    authorizationBlocked: code !== undefined && BLOCKED_CODES.has(code),
  })
}

export const requestJson = async (
  fetchImpl: FetchLike<string>,
  operation: string,
  input: string,
  init: Parameters<typeof requestResponse<string>>[3] & { emptyOk?: boolean } = {},
): Promise<{ status: number; body: unknown }> => {
  const response = await requestResponse<string>(fetchImpl, operation, input, init)
  const empty = !response.ok || (init.emptyOk && (response.status === 202 || response.status === 204))
  return { status: response.status, body: empty ? undefined : await response.json() }
}

/** A Graph call with a JSON body: one place that sets the bearer and content type. */
export const graphJson = (
  fetchImpl: FetchLike<string>,
  operation: string,
  accessToken: string,
  url: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: unknown }> => requestJson(fetchImpl, operation, url, {
  method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
  headers: {
    authorization: `Bearer ${accessToken}`,
    ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
    ...init.headers,
  },
  ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
})

/** OData string literal: a single quote is doubled, then the whole is URL-encoded. */
export const odataString = (value: string): string =>
  encodeURIComponent(`'${value.replaceAll("'", "''")}'`)

export const encodeForm = (fields: Record<string, string>): string =>
  Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&')
