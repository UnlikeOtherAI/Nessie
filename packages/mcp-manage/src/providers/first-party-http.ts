import { pinnedFetch } from '@nessie/runtime/url-safety'
import type { XeroHttpOptions } from '@nessie/xero-connect'

/** A rejected credential enters the shared connector reconnect flow. */
export class FirstPartyAuthError extends Error {
  override readonly name = 'FirstPartyAuthError'
  constructor(provider: string) { super(`${provider} rejected this connection's credential (HTTP 401).`) }
}

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

/** Read incrementally: neither a dishonest Content-Length nor a huge JSON body escapes the budget. */
const boundedJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader()
  if (!reader) return null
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
  const text = Buffer.concat(chunks).toString('utf8')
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
  headers?: Record<string, string>
  http?: XeroHttpOptions
}): Promise<{ success: boolean; output: string; authStatusCode?: 403 }> => {
  if (!/^[\x21-\x7e]{1,8192}$/.test(input.accessToken)) {
    return { success: false, output: 'This connection has an invalid credential. Reconnect the app.' }
  }
  const credential = input.credentialHeader === undefined ? BEARER : input.credentialHeader
  const form = input.bodyFormat === 'form'
  try {
    const body = input.body === undefined ? undefined : form ? formBody(input.body) : JSON.stringify(input.body)
    const response = await pinnedFetch(input.url, {
      method: input.method ?? 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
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
      await response.body?.cancel()
      const detail = response.status === 403 ? 'refused access. Check the account permissions'
        : response.status === 429 ? 'is rate limited. Try again later'
          : `could not complete this request (HTTP ${response.status})`
      return { success: false, output: `${input.provider} ${detail}.`, ...(response.status === 403 ? { authStatusCode: 403 as const } : {}) }
    }
    if (response.status === 204) return { success: true, output: 'null' }
    return { success: true, output: JSON.stringify(await boundedJson(response)) }
  } catch (error) {
    if (error instanceof FirstPartyAuthError) throw error
    return { success: false, output: `${input.provider} could not return a valid response within the connection limits.` }
  }
}
