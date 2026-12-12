import { pinnedFetch } from '@nessie/runtime/url-safety'
import type { XeroHttpOptions } from '@nessie/xero-connect'

/** A rejected credential enters the shared connector reconnect flow. */
export class FirstPartyAuthError extends Error {
  override readonly name = 'FirstPartyAuthError'
  constructor(provider: string) { super(`${provider} rejected this connection's credential (HTTP 401).`) }
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

/** Read incrementally: neither a dishonest Content-Length nor a huge JSON body escapes the budget. */
const boundedBytes = async (response: Response): Promise<Buffer> => {
  const reader = response.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  let bytes = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) throw new Error('Provider response exceeds the size limit')
      chunks.push(next.value)
    }
  } finally { await reader.cancel().catch(() => undefined) }
  return Buffer.concat(chunks)
}

const boundedJson = async (response: Response): Promise<unknown> => {
  const text = (await boundedBytes(response)).toString('utf8')
  // A vendor may confirm a write with an empty body (LinkedIn's 201 for a new post); that is a success, not a failure.
  return text.trim() === '' ? null : JSON.parse(text) as unknown
}

/**
 * Where the credential goes: `Authorization: Bearer <token>` unless a
 * definition names its own header, or null when the caller has already put it
 * in the address (which, like every request address, never leaves this sender).
 */
export type ProviderCredentialHeader = { name: string; prefix: string }
const BEARER: ProviderCredentialHeader = { name: 'Authorization', prefix: 'Bearer ' }

/** Google's ErrorInfo reason is machine-readable. Never reflect a provider message or its metadata. */
async function analyticsPermissionError(response: Response): Promise<string> {
  const body: unknown = await boundedJson(response).catch(() => null)
  const error = body && typeof body === 'object' && 'error' in body ? body.error : null
  const details = error && typeof error === 'object' && 'details' in error && Array.isArray(error.details) ? error.details : []
  for (const detail of details) {
    if (detail?.['@type'] !== 'type.googleapis.com/google.rpc.ErrorInfo') continue
    if (detail.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') return 'needs additional OAuth permission. Reconnect the account'
    if (detail.reason === 'SERVICE_DISABLED') return 'requires the API to be enabled in the OAuth client’s Google Cloud project'
  }
  return 'refused access to this resource. Check the connected user’s Analytics role on the account or property'
}

/** A flat body as form fields; the definition schema keeps a form body to top-level scalars. */
const formBody = (body: unknown): string => {
  const fields = new URLSearchParams()
  for (const [key, value] of Object.entries(body as Record<string, unknown>)) {
    if (value === null || typeof value === 'object') throw new Error('A form body holds only scalars')
    fields.set(key, String(value))
  }
  return fields.toString()
}

/** Pinned DNS, no redirects, bounded time/body, and no provider error body in diagnostics. */
export const readProviderJson = async (input: {
  provider: string
  url: string
  accessToken: string
  credentialHeader?: ProviderCredentialHeader | null
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  /** JSON by default; `form` sends a flat body as `application/x-www-form-urlencoded` (Twilio). */
  bodyFormat?: 'json' | 'form'
  /** Multipart bodies supply their own boundary through fetch. */
  multipart?: FormData
  /** A bounded slice of a binary PDF for a tool that explicitly requests its content. */
  pdfSlice?: { offset: number; length: number }
  headers?: Record<string, string>
  http?: XeroHttpOptions
}): Promise<{ success: boolean; output: string; authStatusCode?: 403 }> => {
  if (!/^[\x21-\x7e]{1,8192}$/.test(input.accessToken)) {
    return { success: false, output: 'This connection has an invalid credential. Reconnect the app.' }
  }
  const credential = input.credentialHeader === undefined ? BEARER : input.credentialHeader
  const form = input.bodyFormat === 'form'
  try {
    const body = input.multipart ?? (input.body === undefined ? undefined
      : form ? formBody(input.body) : JSON.stringify(input.body))
    const response = await pinnedFetch(input.url, {
      method: input.method ?? 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Accept: input.pdfSlice ? 'application/pdf' : 'application/json',
        ...(body === undefined || input.multipart ? {} : { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
        ...input.headers,
        // Last, so no fixed header can displace the connection's own credential.
        ...(credential ? { [credential.name]: `${credential.prefix}${input.accessToken}` } : {}),
      },
      ...(body === undefined ? {} : { body }),
    }, { resolveHost: input.http?.resolveHost, fetchImpl: input.http?.fetchImpl })
    if (response.status === 401) {
      await response.body?.cancel()
      throw new FirstPartyAuthError(input.provider)
    }
    if (!response.ok) {
      if (response.status === 403 && input.provider === 'Google Analytics') {
        const detail = await analyticsPermissionError(response)
        return { success: false, output: 'Google Analytics ' + detail + '.', authStatusCode: 403 }
      }
      await response.body?.cancel()
      const detail = response.status === 403 ? 'refused access. Check the account permissions'
        : response.status === 429 ? 'is rate limited. Try again later'
          : `could not complete this request (HTTP ${response.status})`
      return { success: false, output: `${input.provider} ${detail}.`, ...(response.status === 403 ? { authStatusCode: 403 as const } : {}) }
    }
    if (input.pdfSlice) {
      const bytes = await boundedBytes(response)
      if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('Expected a PDF')
      const { offset, length } = input.pdfSlice
      const chunk = bytes.subarray(offset, offset + length)
      return { success: true, output: JSON.stringify({ mimeType: 'application/pdf', byteLength: bytes.length,
        offset, nextOffset: offset + chunk.length < bytes.length ? offset + chunk.length : null,
        content: chunk.toString('base64') }) }
    }
    if (response.status === 204) return { success: true, output: 'null' }
    return { success: true, output: JSON.stringify(await boundedJson(response)) }
  } catch (error) {
    if (error instanceof FirstPartyAuthError) throw error
    return { success: false, output: `${input.provider} could not return a valid response within the connection limits.` }
  }
}
