import { randomUUID } from 'node:crypto'

import { findReusedEnvCredential } from './deepsignal-mcp-identity.js'
import { resolveUoaAssuranceReference, type UoaAssuranceResolver } from './uoa-assurance-custody.js'
import {
  createUoaSubjectAssertion,
  loadUoaDelegatedIdentitySettings,
  signWithUoaConfigKey,
  type UoaDelegatedIdentitySettings,
} from './uoa-delegated-identity.js'
import { exchangeUoaDelegation, type UoaExchangeFetch } from './uoa-delegation-exchange.js'
import { safeFetch } from './url-safety.js'

/**
 * Three-proof identity boundary between Nessie and the DeepTest2 subservice,
 * following the exact DeepCRM integration pattern:
 *   1. `Authorization: Bearer <dtk_...>` — Nessie's DeepTest2 app key
 *   2. `X-UOA-Delegation` — 5-minute UOA resource-bound delegation minted from the
 *      person's current Nessie session for DeepTest2's origin
 *   3. `X-Nessie-Context` — short-lived RS256 signed context bound to `sub` and
 *      `delegation_jti`
 */

export const DEEPTEST_APP_KEY_ENV = 'DEEPTEST_APP_KEY'
export const NESSIE_DEEPTEST_API_URL_ENV = 'NESSIE_DEEPTEST_API_URL'

const CONTEXT_TTL_SECONDS = 120
const DELEGATION_FALLBACK_TTL_SECONDS = 300
const DELEGATION_CACHE_SKEW_SECONDS = 30
const DELEGATION_CACHE_LIMIT = 500

export class DeepTestIdentityError extends Error {
  constructor(
    public readonly code: 'DEEPTEST_APP_KEY_INVALID' | 'DEEPTEST_APP_KEY_REUSED',
    message: string,
  ) {
    super(message)
    this.name = 'DeepTestIdentityError'
  }
}

export type DeepTestHumanCall = {
  identity: { subject: string; tokenVersion: number; assuranceCredentialId?: string }
  team: { externalOrgId: string; externalTeamId: string }
  audience: string
  requestId: string
}

export type DeepTestIdentityService = {
  apiBaseUrl: string
  humanRequestHeaders: (call: DeepTestHumanCall) => Promise<Record<string, string>>
}

const envValue = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const value = env[name]?.trim()
  return value ? value : null
}

const tokenJti = (token: string): string | null => {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (claims && typeof claims === 'object' && !Array.isArray(claims)) {
      const jti = (claims as { jti?: unknown }).jti
      return typeof jti === 'string' && jti ? jti : null
    }
    return null
  } catch {
    return null
  }
}

const assertAppKey = (env: NodeJS.ProcessEnv, appKey: string): void => {
  if (!/^dtk_[A-Za-z0-9_-]{16,}$/u.test(appKey)) {
    throw new DeepTestIdentityError(
      'DEEPTEST_APP_KEY_INVALID',
      'The DeepTest application key must start with dtk_ and contain at least 16 key characters.',
    )
  }
  const reused = findReusedEnvCredential(env, appKey, DEEPTEST_APP_KEY_ENV)
  if (reused) {
    throw new DeepTestIdentityError(
      'DEEPTEST_APP_KEY_REUSED',
      `The DeepTest application key must be distinct from ${reused}.`,
    )
  }
}

export const createDeepTestIdentityService = (input: {
  apiBaseUrl: string
  appKey: string
  settings: UoaDelegatedIdentitySettings
  fetchImpl?: UoaExchangeFetch
  now?: () => number
}): DeepTestIdentityService => {
  const fetchImpl: UoaExchangeFetch = input.fetchImpl ?? ((url, init) => safeFetch(url, init))
  const now = input.now ?? Date.now
  const { settings } = input
  const apiBaseUrl = input.apiBaseUrl.replace(/\/+$/, '')
  const delegations = new Map<string, { token: string; jti: string; expiresAt: number }>()

  const delegationFor = async (
    call: Pick<DeepTestHumanCall, 'identity' | 'team'>,
    audience: string,
    nowSeconds: number,
  ): Promise<{ token: string; jti: string }> => {
    const key = [
      audience,
      call.identity.subject,
      call.identity.tokenVersion,
      call.team.externalOrgId,
      call.team.externalTeamId,
      call.identity.assuranceCredentialId ?? '',
    ].join('\n')
    const cached = delegations.get(key)
    if (cached && cached.expiresAt - DELEGATION_CACHE_SKEW_SECONDS > nowSeconds) {
      await resolveUoaAssuranceReference(
        {
          ...call.identity,
          organizationId: call.team.externalOrgId,
          teamId: call.team.externalTeamId,
          clientDomain: settings.sourceDomain,
        },
        settings.assuranceResolver,
      )
      return cached
    }
    const subjectToken = await createUoaSubjectAssertion(
      settings,
      {
        organizationId: call.team.externalOrgId,
        subject: call.identity.subject,
        teamId: call.team.externalTeamId,
        tokenVersion: call.identity.tokenVersion,
        assuranceCredentialId: call.identity.assuranceCredentialId,
      },
      `${settings.authBaseUrl}/auth/token`,
      nowSeconds,
    )
    const exchanged = await exchangeUoaDelegation(settings, fetchImpl, {
      subjectToken,
      scope: 'ai.invoke',
      audience,
      tokenVersion: call.identity.tokenVersion,
      nowSeconds,
      fallbackTtlSeconds: DELEGATION_FALLBACK_TTL_SECONDS,
    })
    const jti = tokenJti(exchanged.token)
    if (!jti) throw new Error('UOA issued a DeepTest delegation without a jti.')
    const entry = { ...exchanged, jti }
    delegations.delete(key)
    if (delegations.size >= DELEGATION_CACHE_LIMIT) {
      const oldest = delegations.keys().next().value
      if (oldest !== undefined) delegations.delete(oldest)
    }
    delegations.set(key, entry)
    return entry
  }

  return {
    apiBaseUrl,
    humanRequestHeaders: async (call) => {
      const audience = new URL(call.audience || apiBaseUrl).origin
      const nowSeconds = Math.floor(now() / 1000)
      const delegation = await delegationFor(call, audience, nowSeconds)
      const context = signWithUoaConfigKey(settings, {
        iss: `https://${settings.sourceDomain}`,
        aud: audience,
        sub: call.identity.subject,
        actor: 'human',
        requestId: call.requestId,
        delegation_jti: delegation.jti,
        iat: nowSeconds,
        exp: nowSeconds + CONTEXT_TTL_SECONDS,
        jti: randomUUID(),
      })
      return {
        Authorization: `Bearer ${input.appKey}`,
        'X-UOA-Delegation': delegation.token,
        'X-Nessie-Context': context,
      }
    },
  }
}

export const createDeepTestIdentityServiceFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  options: { assuranceResolver?: UoaAssuranceResolver; fetchImpl?: UoaExchangeFetch; now?: () => number } = {},
): DeepTestIdentityService | null => {
  const appKey = envValue(env, DEEPTEST_APP_KEY_ENV)
  const apiBaseUrl = envValue(env, NESSIE_DEEPTEST_API_URL_ENV)
  if (!appKey || !apiBaseUrl) return null
  assertAppKey(env, appKey)
  const settings = loadUoaDelegatedIdentitySettings(env)
  if (!settings) return null
  return createDeepTestIdentityService({
    apiBaseUrl,
    appKey,
    settings: { ...settings, assuranceResolver: options.assuranceResolver },
    ...options,
  })
}
