import crypto, { randomUUID } from 'node:crypto'

import { findReusedEnvCredential } from './deepsignal-mcp-identity.js'
import {
  createUoaSubjectAssertion,
  loadUoaDelegatedIdentitySettings,
  signWithUoaConfigKey,
  type UoaDelegatedIdentitySettings,
} from './uoa-delegated-identity.js'
import { exchangeUoaDelegation, type UoaExchangeFetch } from './uoa-delegation-exchange.js'
import { safeFetch } from './url-safety.js'

/**
 * How a person using Nessie's own screens reaches DeepCRM with no DeepCRM
 * sign-in of their own.
 *
 * Every call carries DeepCRM's three proofs (deepcrm.live
 * `docs/spec/nessie-integration.md` §1): Nessie's DeepCRM-issued app key as the
 * bearer, a five-minute UOA delegation minted from the person's current Nessie
 * session through UOA's confidential assertion exchange, and Nessie's signed
 * context. The person's UOA sign-in is the only credential involved — nothing
 * per user is stored, and UOA re-reads their membership at every exchange.
 *
 * The context attests `actor: "human"` and names no agent or run: a click in
 * Nessie is never dressed up as agent work. DeepCRM binds it to the exact
 * invocation — the delegation's `jti`, the tool name and the canonical-JSON
 * hash of the arguments — so each tool call gets its own context.
 */

/** The deployment variable holding Nessie's DeepCRM-issued app key. */
export const DEEPCRM_MCP_CREDENTIAL_REF = 'DEEPCRM_MCP_APP_KEY'

const CONTEXT_TTL_SECONDS = 120
const DELEGATION_FALLBACK_TTL_SECONDS = 300
const DELEGATION_CACHE_SKEW_SECONDS = 30
const DELEGATION_CACHE_LIMIT = 500

export class DeepCrmMcpIdentityError extends Error {
  constructor(
    public readonly code: 'DEEPCRM_MCP_APP_KEY_INVALID' | 'DEEPCRM_MCP_APP_KEY_REUSED',
    message: string,
  ) {
    super(message)
    this.name = 'DeepCrmMcpIdentityError'
  }
}

/** One DeepCRM tool call made for a signed-in person. */
export type DeepCrmHumanToolCall = {
  /** The person's current UOA session: subject and credential epoch. */
  identity: { subject: string; tokenVersion: number }
  /** The UOA organisation and team whose DeepCRM tenant the call acts in. */
  team: { externalOrgId: string; externalTeamId: string }
  /** The DeepCRM origin, e.g. `https://api.deepcrm.live`. */
  audience: string
  tool: string
  /** JSON arguments exactly as they will be sent (see `deepCrmToolArguments`). */
  args: Record<string, unknown>
  requestId: string
}

export type DeepCrmMcpIdentityService = {
  /** `Authorization` for every DeepCRM request: Nessie's app key. */
  appCredentialHeaders: () => Record<string, string>
  /** `X-UOA-Delegation` and `X-Nessie-Context` for one tool call. */
  humanToolCallHeaders: (call: DeepCrmHumanToolCall) => Promise<Record<string, string>>
}

const envValue = (env: NodeJS.ProcessEnv, name: string): string | null => {
  const value = env[name]?.trim()
  return value ? value : null
}

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const canonical = (value: unknown): string => {
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value.normalize('NFC'))
  if (typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isJsonObject(value)) {
    return `{${Object.keys(value).sort()
      .map((key) => `${JSON.stringify(key.normalize('NFC'))}:${canonical(value[key])}`).join(',')}}`
  }
  throw new Error('DeepCRM tool arguments must be JSON values.')
}

/**
 * The arguments as DeepCRM will receive them. JSON drops `undefined` members on
 * the wire, and the hash has to be taken over what DeepCRM parses, so both the
 * hash and the request use this form.
 */
export const deepCrmToolArguments = (args: Record<string, unknown>): Record<string, unknown> =>
  JSON.parse(JSON.stringify(args)) as Record<string, unknown>

/**
 * DeepCRM's `args_sha256`: SHA-256 of the canonical JSON — keys sorted
 * recursively, strings NFC-normalised, no whitespace — exactly as
 * deepcrm.live `packages/db/src/canonical-json.ts` computes it.
 */
export const deepCrmArgumentsSha256 = (args: Record<string, unknown>): string =>
  crypto.createHash('sha256').update(canonical(args), 'utf8').digest('hex')

const tokenJti = (token: string): string | null => {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return isJsonObject(claims) && typeof claims.jti === 'string' && claims.jti ? claims.jti : null
  } catch {
    return null
  }
}

const assertAppKey = (env: NodeJS.ProcessEnv, appKey: string): void => {
  if (!/^dck_[A-Za-z0-9_-]{24,}$/u.test(appKey)) {
    throw new DeepCrmMcpIdentityError(
      'DEEPCRM_MCP_APP_KEY_INVALID',
      'The DeepCRM MCP application key has an invalid format.',
    )
  }
  const reused = findReusedEnvCredential(env, appKey, DEEPCRM_MCP_CREDENTIAL_REF)
  if (reused) {
    throw new DeepCrmMcpIdentityError(
      'DEEPCRM_MCP_APP_KEY_REUSED',
      `The DeepCRM MCP application key must be distinct from ${reused}.`,
    )
  }
}

export const createDeepCrmMcpIdentityService = (input: {
  appKey: string
  settings: UoaDelegatedIdentitySettings
  /** Tests inject UOA; production dials it through the pinned egress transport. */
  fetchImpl?: UoaExchangeFetch
  now?: () => number
}): DeepCrmMcpIdentityService => {
  const fetchImpl: UoaExchangeFetch = input.fetchImpl ?? ((url, init) => safeFetch(url, init))
  const now = input.now ?? Date.now
  const { settings } = input
  const delegations = new Map<string, { token: string; jti: string; expiresAt: number }>()

  const delegationFor = async (
    call: DeepCrmHumanToolCall,
    audience: string,
    nowSeconds: number,
  ): Promise<{ token: string; jti: string }> => {
    const key = [
      audience, call.identity.subject, call.identity.tokenVersion,
      call.team.externalOrgId, call.team.externalTeamId,
    ].join('\n')
    const cached = delegations.get(key)
    if (cached && cached.expiresAt - DELEGATION_CACHE_SKEW_SECONDS > nowSeconds) return cached
    const subjectToken = createUoaSubjectAssertion(settings, {
      organizationId: call.team.externalOrgId,
      subject: call.identity.subject,
      teamId: call.team.externalTeamId,
      tokenVersion: call.identity.tokenVersion,
    }, `${settings.authBaseUrl}/auth/token`, nowSeconds)
    const exchanged = await exchangeUoaDelegation(settings, fetchImpl, {
      subjectToken,
      scope: 'ai.invoke',
      audience,
      tokenVersion: call.identity.tokenVersion,
      nowSeconds,
      fallbackTtlSeconds: DELEGATION_FALLBACK_TTL_SECONDS,
    })
    const jti = tokenJti(exchanged.token)
    if (!jti) throw new Error('UOA issued a DeepCRM delegation without a jti.')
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
    appCredentialHeaders: () => ({ Authorization: `Bearer ${input.appKey}` }),
    async humanToolCallHeaders(call) {
      const audience = new URL(call.audience).origin
      const nowSeconds = Math.floor(now() / 1000)
      const delegation = await delegationFor(call, audience, nowSeconds)
      const context = signWithUoaConfigKey(settings, {
        iss: `https://${settings.sourceDomain}`,
        aud: audience,
        sub: call.identity.subject,
        actor: 'human',
        requestId: call.requestId,
        delegation_jti: delegation.jti,
        tool: call.tool,
        args_sha256: deepCrmArgumentsSha256(call.args),
        iat: nowSeconds,
        exp: nowSeconds + CONTEXT_TTL_SECONDS,
        jti: randomUUID(),
      })
      return { 'X-UOA-Delegation': delegation.token, 'X-Nessie-Context': context }
    },
  }
}

/**
 * Build the DeepCRM caller once per process. Null — DeepCRM unavailable on this
 * instance, which Clients says in words — when the deployment holds no DeepCRM
 * app key or no UOA signer. A key that is present but malformed or reused from
 * another secret refuses startup, as the DeepSignal key does.
 */
export const createDeepCrmMcpIdentityServiceFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  options: { fetchImpl?: UoaExchangeFetch; now?: () => number } = {},
): DeepCrmMcpIdentityService | null => {
  const appKey = envValue(env, DEEPCRM_MCP_CREDENTIAL_REF)
  if (!appKey) return null
  assertAppKey(env, appKey)
  const settings = loadUoaDelegatedIdentitySettings(env)
  if (!settings) return null
  return createDeepCrmMcpIdentityService({ appKey, settings, ...options })
}
