import { createPrivateKey, randomUUID, sign } from 'node:crypto'

import type { LedgerAttribution } from './ledger.js'
import type { UoaProductIdentity } from './uoa-delegated-identity.js'
import { safeFetch, type PinnedFetch, type ResolveHost } from './url-safety.js'

const PATH = '/billing/v1/credit-budgets/scopes'
const DEFAULT_BASE = 'https://authentication.unlikeotherai.com'

type NativeRunScope = {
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

export type NativeScopeRegistrar = (
  attribution: LedgerAttribution,
  identity: UoaProductIdentity,
  origin: Record<string, string>,
) => Promise<void>

const envValue = (env: NodeJS.ProcessEnv, key: string): string | null =>
  env[key]?.trim() || null

const originUrl = (raw: string, production: boolean): string => {
  const url = new URL(raw)
  if ((production && url.protocol !== 'https:')
    || (!production && !['https:', 'http:'].includes(url.protocol))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Native budget scope registration requires a credential-free UOA origin.')
  }
  return url.origin
}

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/**
 * Register the immutable admission tuple before a paid dispatch can use a
 * finite run cap. UOA verifies this actor against the current original owner;
 * the tuple comes only from RunBillingOrigin, never from request headers.
 */
export const createNativeScopeRegistrarFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  deps: { fetchImpl?: PinnedFetch; resolveHost?: ResolveHost } = {},
): NativeScopeRegistrar | null => {
  const appKey = envValue(env, 'UOA_BILLING_APP_KEY_NESSIE')
  const rawKey = envValue(env, 'UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE')
  if (!appKey && !rawKey) return null
  if (!appKey || !/^uoa_app_[A-Za-z0-9_-]{16,}$/.test(appKey) || !rawKey) {
    throw new Error('Native budget scope registration requires Nessie billing credentials.')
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
    throw new Error('Native budget scope registration requires a private RS256 actor key.')
  }
  const privateKey = createPrivateKey({ format: 'jwk', key: parsed })
  const delivered = new Set<string>()

  const register = async (scope: NativeRunScope, identity: UoaProductIdentity) => {
    const cacheKey = [scope.organization_id, scope.team_id, scope.scope_id,
      scope.created_at, scope.owner_sub].join(':')
    if (delivered.has(cacheKey)) return
    const now = Math.floor(Date.now() / 1000)
    const signingInput = `${encode({ alg: 'RS256', kid: parsed.kid, typ: 'JWT' })}.${encode({
      iss: actorIssuer,
      aud: `${baseUrl}${PATH}`,
      sub: identity.subject,
      product: 'nessie',
      organisation_id: identity.organizationId,
      team_id: identity.teamId,
      tv: identity.tokenVersion,
      native_scope: scope,
      iat: now,
      exp: now + 45,
      jti: randomUUID(),
    })}`
    const actor = `${signingInput}.${sign('RSA-SHA256', Buffer.from(signingInput),
      privateKey).toString('base64url')}`
    let response: Response
    try {
      response = await safeFetch(`${baseUrl}${PATH}`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'X-UOA-App-Key': appKey,
          'X-UOA-Actor': actor,
        },
        body: JSON.stringify(scope),
        signal: AbortSignal.timeout(10_000),
      }, { fetchImpl: deps.fetchImpl, resolveHost: deps.resolveHost, maxRedirects: 0 })
    } catch {
      throw new Error('UnlikeOtherAI native budget scope registration is unavailable.')
    }
    if (response.status !== 201) {
      throw new Error(`UnlikeOtherAI refused native budget scope registration (${response.status}).`)
    }
    let accepted: unknown
    try {
      accepted = await response.json()
    } catch {
      throw new Error('UnlikeOtherAI returned an invalid native budget scope acknowledgement.')
    }
    if (!accepted || typeof accepted !== 'object'
      || (accepted as Record<string, unknown>).status !== 'registered'
      || (accepted as Record<string, unknown>).scope_id !== scope.scope_id
      || (accepted as Record<string, unknown>).scope_type !== scope.scope_type
      || (accepted as Record<string, unknown>).created_at !== scope.created_at) {
      throw new Error('UnlikeOtherAI returned an invalid native budget scope acknowledgement.')
    }
    delivered.add(cacheKey)
  }

  return async (attribution, identity, origin) => {
    if (!attribution.runId || !identity.organizationId || !identity.teamId
      || !origin.run_started_at || origin.run_owner_sub !== identity.subject) {
      throw new Error('Paid run lacks a registered original billing owner and birth.')
    }
    const common = {
      product: 'nessie' as const,
      organization_id: identity.organizationId,
      team_id: identity.teamId,
      scope_type: 'run' as const,
      owner_sub: identity.subject,
    }
    await register({ ...common, scope_id: attribution.runId,
      created_at: origin.run_started_at }, identity)
    if (origin.budget_run_id && origin.budget_run_id !== attribution.runId) {
      if (!origin.budget_run_started_at || origin.budget_run_owner_sub !== identity.subject) {
        throw new Error('Paid run lacks original root billing ownership proof.')
      }
      await register({ ...common, scope_id: origin.budget_run_id,
        created_at: origin.budget_run_started_at }, identity)
    }
  }
}
