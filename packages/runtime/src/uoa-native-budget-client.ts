import { createPrivateKey, randomUUID, sign } from 'node:crypto'

import type { UoaProductIdentity } from './uoa-delegated-identity.js'
import { safeFetch, type PinnedFetch, type ResolveHost } from './url-safety.js'

const DEFAULT_BASE = 'https://authentication.unlikeotherai.com'
const BUDGET_PATH = '/billing/v1/credit-budgets'
const SCOPE_PATH = `${BUDGET_PATH}/scopes`

export type NativeRunScope = {
  product: 'nessie'
  organization_id: string
  team_id: string
  scope_type: 'run'
  scope_id: string
  created_at: string
  owner_sub: string
}

type ActorJwk = { kty: 'RSA'; kid: string; d: string; n: string; e: string;
  alg?: string; use?: string }

const envValue = (env: NodeJS.ProcessEnv, key: string): string | null =>
  env[key]?.trim() || null

const originUrl = (raw: string, production: boolean): string => {
  const url = new URL(raw)
  if ((production && url.protocol !== 'https:')
    || (!production && !['https:', 'http:'].includes(url.protocol))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Native budget requests require a credential-free UOA origin.')
  }
  return url.origin
}

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** Only fixed UOA budget paths can be reached with the lifecycle app key. */
export const createNativeBudgetClientFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  deps: { fetchImpl?: PinnedFetch; resolveHost?: ResolveHost } = {},
) => {
  const appKey = envValue(env, 'UOA_BILLING_APP_KEY_NESSIE')
  const rawKey = envValue(env, 'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE')
  if (!appKey && !rawKey) return null
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey) || !rawKey) {
    throw new Error('Native budget requests require Nessie billing credentials.')
  }
  const production = envValue(env, 'NODE_ENV') === 'production'
  const baseUrl = originUrl(envValue(env, 'UOA_BASE_URL') ?? DEFAULT_BASE, production)
  const actorIssuer = originUrl(
    envValue(env, 'NESSIE_API_PUBLIC_URL') ?? 'http://localhost:5454', production)
  const parsed = JSON.parse(rawKey) as ActorJwk
  if (parsed.kty !== 'RSA' || typeof parsed.kid !== 'string'
    || typeof parsed.d !== 'string' || typeof parsed.n !== 'string'
    || typeof parsed.e !== 'string' || (parsed.alg && parsed.alg !== 'RS256')
    || (parsed.use && parsed.use !== 'sig')) {
    throw new Error('Native budget requests require a private RS256 actor key.')
  }
  const privateKey = createPrivateKey({ format: 'jwk', key: parsed })

  const request = async (
    identity: UoaProductIdentity,
    method: 'GET' | 'POST' | 'PUT',
    path: typeof BUDGET_PATH | typeof SCOPE_PATH,
    body?: Record<string, unknown>,
    nativeScope?: NativeRunScope,
  ): Promise<{ status: number; value: unknown }> => {
    if (!identity.organizationId || !identity.teamId) {
      throw new Error('Native budget requests require an active UOA organization and team.')
    }
    const now = Math.floor(Date.now() / 1000)
    const signingInput = `${encode({ alg: 'RS256', kid: parsed.kid, typ: 'JWT' })}.${encode({
      iss: actorIssuer, aud: `${baseUrl}${path}`, sub: identity.subject,
      product: 'nessie', organisation_id: identity.organizationId,
      team_id: identity.teamId, tv: identity.tokenVersion,
      ...(nativeScope ? { native_scope: nativeScope } : {}),
      iat: now, exp: now + 45, jti: randomUUID(),
    })}`
    const actor = `${signingInput}.${sign('RSA-SHA256', Buffer.from(signingInput),
      privateKey).toString('base64url')}`
    const url = new URL(`${baseUrl}${path}`)
    if (method === 'GET') url.search = new URLSearchParams({
      product: 'nessie', organization_id: identity.organizationId,
      team_id: identity.teamId,
    }).toString()
    let response: Response
    try {
      response = await safeFetch(url.toString(), {
        method,
        headers: {
          Accept: 'application/json', 'Content-Type': 'application/json',
          'Cache-Control': 'no-store', 'X-UOA-App-Key': appKey, 'X-UOA-Actor': actor,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10_000),
      }, { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0 })
    } catch {
      throw new Error('UnlikeOtherAI native budget authority is unavailable.')
    }
    if (!response.ok) {
      throw new Error(`UnlikeOtherAI refused native budget authority (${response.status}).`)
    }
    try {
      return { status: response.status, value: await response.json() as unknown }
    } catch {
      throw new Error('UnlikeOtherAI returned invalid native budget JSON.')
    }
  }

  return {
    register: async (identity: UoaProductIdentity, scope: NativeRunScope): Promise<void> => {
      const result = await request(identity, 'POST', SCOPE_PATH, scope, scope)
      const value = result.value as Record<string, unknown> | null
      if (result.status !== 201 || value?.status !== 'registered'
        || value.scope_type !== 'run' || value.scope_id !== scope.scope_id
        || value.created_at !== scope.created_at) {
        throw new Error('UnlikeOtherAI returned an invalid native scope acknowledgement.')
      }
    },
    list: async (identity: UoaProductIdentity): Promise<unknown> =>
      (await request(identity, 'GET', BUDGET_PATH)).value,
    put: async (identity: UoaProductIdentity, body: Record<string, unknown>): Promise<unknown> =>
      (await request(identity, 'PUT', BUDGET_PATH, body)).value,
  }
}
