import { safeFetch } from '@nessie/runtime'

import { CustomerImportError } from '../customer-import/errors.js'

/**
 * The one transport the import's sign-in sources (Mailchimp, LinkedIn) are
 * read through: IP-pinned, no redirects with a credential on board, a named
 * host or nothing, ten seconds, and a bounded body. It answers the status and
 * the parsed JSON and leaves what a status means to the caller, because a 404
 * ends a LinkedIn read and fails a Mailchimp one.
 */
export type ImportSourceFetch = typeof safeFetch

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 10_000

const failed = (): CustomerImportError =>
  new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'The source could not be read. Try again.')

const readBody = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      size += next.value.byteLength
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel()
        throw failed()
      }
      chunks.push(next.value)
    }
  } finally { reader.releaseLock() }
  if (size === 0) return null
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  try { return JSON.parse(new TextDecoder().decode(bytes)) as unknown } catch { return null }
}

export const requestImportSource = async (input: {
  url: URL
  /** The hosts this service is ever asked on; a URL anywhere else is never dialled. */
  hosts: readonly string[]
  method?: 'GET' | 'POST'
  headers?: Record<string, string>
  /** Sent `application/x-www-form-urlencoded`, as both services' token endpoints take it. */
  form?: Record<string, string>
  fetchImpl?: ImportSourceFetch
}): Promise<{ status: number; json: unknown }> => {
  if (input.url.protocol !== 'https:' || !input.hosts.includes(input.url.hostname)) throw failed()
  let response: Response
  try {
    response = await (input.fetchImpl ?? safeFetch)(input.url, {
      method: input.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(input.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...input.headers,
      },
      ...(input.form ? { body: new URLSearchParams(input.form).toString() } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    throw failed()
  }
  return { status: response.status, json: await readBody(response) }
}

/** What a refusal means to the person: sign in again, wait, or try again. */
export const refuseImportSource = (status: number): never => {
  if (status === 401 || status === 403) {
    throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The sign-in no longer allows this. Connect again.')
  }
  if (status === 429) throw new CustomerImportError(429, 'IMPORT_REMOTE_BUSY', 'The source is busy. Try again in a minute.')
  throw failed()
}

export const jsonObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

/** A text or number as the staged table keeps a value; anything else is not a value. */
export const scalar = (value: unknown): string | null =>
  typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null
