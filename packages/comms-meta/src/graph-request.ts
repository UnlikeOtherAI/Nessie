import { safeFetch } from '@nessie/runtime'

import { classifyMetaResponse, graphErrorOf, MetaGraphError } from './errors.js'

/** Meta's two hosts. Constants, never configuration. */
export const META_GRAPH_ORIGIN = 'https://graph.facebook.com'
export const META_DIALOG_ORIGIN = 'https://www.facebook.com'

const TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 1_048_576

export type MetaFetch = typeof safeFetch

export type GraphRequest = {
  method: 'GET' | 'POST' | 'DELETE'
  /** The path after the version, e.g. `/me/accounts`. */
  path: string
  /** Non-secret parameters, except the documented Embedded Signup GET code exchange. Never log request URLs. */
  query?: Record<string, string>
  /** Sent only as `Authorization: Bearer`. */
  token?: string
  json?: unknown
  form?: Record<string, string>
  /** A file upload; its boundary is set by the transport. */
  multipart?: FormData
  /** An upload carries megabytes, so it may take longer than the usual deadline. */
  timeoutMs?: number
}

const unknownOutcome = (httpStatus: number | null = null) =>
  new MetaGraphError({ code: 'DELIVERY_UNKNOWN', httpStatus })

/** The whole body, refused past 1 MiB, so a hostile or broken answer cannot exhaust memory. */
const readCapped = async (response: Response): Promise<string> => {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw unknownOutcome(response.status)
      }
      chunks.push(next.value)
    }
  } catch (error) {
    if (error instanceof MetaGraphError) throw error
    // The body stopped mid-way (a timeout, a reset): the outcome is unknown.
    throw unknownOutcome(response.status)
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks).toString('utf8')
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * One Graph call. Every call goes through `safeFetch` with credentials marked
 * present and no redirect followed, a 10 second deadline, an uncompressed body
 * and a 1 MiB cap. A thrown error is always a `MetaGraphError` built from
 * numbers alone: it never carries the URL (the OAuth exchange puts the app
 * secret in the request), a token, or Meta's own text.
 */
export const graphRequest = async (
  fetchImpl: MetaFetch,
  graphVersion: string,
  request: GraphRequest,
): Promise<unknown> => {
  const url = new URL(`${META_GRAPH_ORIGIN}/${graphVersion}${request.path}`)
  for (const [name, value] of Object.entries(request.query ?? {})) url.searchParams.set(name, value)
  const headers: Record<string, string> = {
    accept: 'application/json',
    // A compressed body could otherwise expand past the cap.
    'accept-encoding': 'identity',
  }
  if (request.token) headers.authorization = `Bearer ${request.token}`
  let body: string | FormData | undefined
  if (request.json !== undefined) {
    headers['content-type'] = 'application/json'
    body = JSON.stringify(request.json)
  } else if (request.form) {
    headers['content-type'] = 'application/x-www-form-urlencoded'
    body = new URLSearchParams(request.form).toString()
  } else if (request.multipart) {
    body = request.multipart
  }
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: request.method,
      headers,
      ...(body === undefined ? {} : { body }),
      signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    // A timeout, a refused address or a network failure: whether Meta saw the
    // request is unknown. The cause is dropped on purpose — it can name the URL.
    throw unknownOutcome()
  }
  const parsed = parseJson(await readCapped(response))
  if (!response.ok || graphErrorOf(parsed)) throw classifyMetaResponse(response.status, parsed)
  if (parsed === undefined) throw unknownOutcome(response.status)
  return parsed
}

/** Graph object ids are numeric; anything else would change the request path. */
export const graphId = (value: string): string => {
  if (!/^\d{1,40}$/.test(value)) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
  return value
}
