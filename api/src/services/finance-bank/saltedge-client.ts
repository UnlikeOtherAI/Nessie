import { pinnedFetch } from '@nessie/runtime/url-safety'
import { createHash, createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { z } from 'zod'
import { BankProviderError, parseBankResponse, type BankEnvironment, type BankHttp } from './provider.js'

export const providerId = z.string().regex(/^\d{1,40}$/)
const origin = 'https://www.saltedge.com'
const meta = z.object({ next_id: providerId.nullable() })
export type SaltEdgeSettings = { environment: BankEnvironment; appId: string; secret: string; signingKey?: KeyObject }

export function saltEdgeSettings(env = process.env): SaltEdgeSettings | null {
  const environment = env.NESSIE_SALTEDGE_ENVIRONMENT
  const appId = env.NESSIE_SALTEDGE_APP_ID
  const secret = env.NESSIE_SALTEDGE_SECRET
  if (!appId || !secret || (environment !== 'sandbox' && environment !== 'production')) return null
  try {
    const pem = env.NESSIE_SALTEDGE_PRIVATE_KEY
    const signingKey = pem ? createPrivateKey(pem.replace(/\\n/g, '\n')) : undefined
    if (signingKey && signingKey.asymmetricKeyType !== 'rsa') return null
    if (!signingKey && environment === 'production') return null
    return { environment, appId, secret, signingKey }
  } catch { return null }
}

class SaltEdgeRequestError extends BankProviderError {
  constructor(readonly code: string) { super(code === 'ConnectionNotFound' ? 'removed' : 'retry') }
}
export function saltEdgeClient(settings: SaltEdgeSettings, transport: BankHttp) {
  const installation = 'saltedge:' + settings.environment + ':' + createHash('sha256').update(settings.appId).digest('hex')
  async function call<T extends z.ZodTypeAny>(method: 'GET' | 'POST' | 'DELETE', path: string, schema: T,
    options: { query?: Record<string, string>; data?: object } = {}): Promise<z.output<T>> {
    const url = new URL('/api/v6/' + path, origin)
    if (options.query) url.search = new URLSearchParams(options.query).toString()
    const body = options.data ? JSON.stringify({ data: options.data }) : ''
    const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json',
      'App-id': settings.appId, Secret: settings.secret }
    if (settings.signingKey) {
      const expiry = String(Math.floor(Date.now() / 1000) + 60)
      headers['Expires-at'] = expiry
      const message = Buffer.from([expiry, method, url.href, body].join('|'))
      headers.Signature = sign('RSA-SHA256', message, settings.signingKey).toString('base64')
    }
    const res = await pinnedFetch(url, { method, headers, ...(body && { body }),
      redirect: 'error', signal: AbortSignal.timeout(12000) }, transport)
    const parsed = parseBankResponse(await res.text())
    if (!res.ok) {
      const failure = z.object({ error: z.object({ class: z.string() }) }).safeParse(parsed)
      throw new SaltEdgeRequestError(failure.success ? failure.data.error.class : '')
    }
    return schema.parse(parsed)
  }
  async function* pages<T extends z.ZodTypeAny>(path: string, row: T, query: Record<string, string> = {}) {
    const seen = new Set<string>()
    let from: string | null = null
    const schema = z.object({ data: z.array(row), meta })
    do {
      const result: z.output<typeof schema> = await call('GET', path, schema, {
        query: { ...query, per_page: '500', ...(from && { from_id: from }) },
      })
      yield result.data as z.output<T>[]
      from = result.meta.next_id
      if (from && (seen.has(from) || seen.size >= 200)) throw new BankProviderError('retry')
      if (from) seen.add(from)
    } while (from)
  }
  return { call, pages, installation }
}
export type SaltEdgeClient = ReturnType<typeof saltEdgeClient>
export const duplicatedCustomer = (error: unknown) =>
  error instanceof SaltEdgeRequestError && error.code === 'DuplicatedCustomer'
