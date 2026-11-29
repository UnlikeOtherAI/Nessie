import { createHash } from 'node:crypto'
import { pinnedFetch } from '@nessie/runtime/url-safety'
import { z } from 'zod'
import { BankProviderError, type BankEnvironment, type BankHttp } from './provider.js'

export type FinApiSettings = { environment: BankEnvironment; clientId: string; clientSecret: string }
export function finApiSettings(env = process.env): FinApiSettings | null {
  const environment = env.NESSIE_FINAPI_ENVIRONMENT
  const clientId = env.NESSIE_FINAPI_CLIENT_ID
  const clientSecret = env.NESSIE_FINAPI_CLIENT_SECRET
  if (!clientId || !clientSecret || (environment !== 'sandbox' && environment !== 'production')) return null
  return { environment, clientId, clientSecret }
}

export const finApiId = z.string().regex(/^[1-9]\d{0,18}$/)
const providerError = z.object({ errors: z.array(z.object({ code: z.string() })) })
class FinApiError extends BankProviderError {
  constructor(readonly status: number, readonly codes: string[]) { super('retry') }
}
export const existingFinApiUser = (e: unknown) =>
  e instanceof FinApiError && e.status === 422 && e.codes.includes('ENTITY_EXISTS')
export const missingFinApiRecord = (e: unknown) =>
  e instanceof FinApiError && e.status === 404 && e.codes.includes('UNKNOWN_ENTITY')

type Request = { method?: 'GET' | 'POST' | 'DELETE'; token?: string; body?: URLSearchParams | object }
export function finApiClient(settings: FinApiSettings, transport: BankHttp) {
  const server = settings.environment === 'production' ? 'live' : 'sandbox'
  const origins = { access: 'https://' + server + '.finapi.io', form: 'https://webform-' + server + '.finapi.io' }
  const scope = (teamId: string) => 'finapi:' + createHash('sha256').update(JSON.stringify([server, settings.clientId, teamId])).digest('hex')
  async function request<T extends z.ZodTypeAny>(service: keyof typeof origins, path: string, schema: T,
    options: Request = {}): Promise<z.output<T>> {
    const headers = new Headers({ Accept: 'application/json' })
    if (options.token) headers.set('Authorization', 'Bearer ' + options.token)
    const { body } = options
    if (body) headers.set('Content-Type', body instanceof URLSearchParams ? 'application/x-www-form-urlencoded' : 'application/json')
    const url = new URL(path, origins[service])
    if (url.origin !== origins[service]) throw new BankProviderError('retry')
    const res = await pinnedFetch(url, { method: options.method ?? 'GET', headers,
      ...(body && { body: body instanceof URLSearchParams ? body.toString() : JSON.stringify(body) }),
      redirect: 'error', signal: AbortSignal.timeout(12_000) }, transport)
    const raw = await res.text()
    // finAPI uses JSON numbers for int64 identifiers as well as decimal amounts.
    const data: unknown = raw ? JSON.parse(raw, (_key: string, value: unknown, ctx?: { source?: string }) =>
      typeof value === 'number' ? ctx?.source : value) : null
    if (!res.ok) {
      const parsed = providerError.safeParse(data)
      throw new FinApiError(res.status, parsed.success ? parsed.data.errors.map(e => e.code) : [])
    }
    return schema.parse(data)
  }
  async function authorize(user?: { id: string; password: string }) {
    const body = new URLSearchParams({ client_id: settings.clientId, client_secret: settings.clientSecret,
      ...(user ? { grant_type: 'password', username: user.id, password: user.password } : { grant_type: 'client_credentials' }) })
    const result = await request('access', '/api/v2/oauth/token', z.object({ access_token: z.string().min(1) }), { method: 'POST', body })
    return result.access_token
  }
  return { request, authorize, scope, formOrigin: origins.form }
}
export type FinApiClient = ReturnType<typeof finApiClient>
