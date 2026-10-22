import { resolveUoaAssuranceReference } from './uoa-assurance-custody.js'
import type { UoaAssuranceResolver } from './uoa-assurance-custody.js'
import crypto, { randomUUID } from 'node:crypto'

import type { AuthorizedActionContext } from '@nessie/schemas'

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
 * A person's own click attests `actor: "human"` and names no agent or run: a
 * click in Nessie is never dressed up as agent work. An agent's call carries
 * no `actor` claim and names the agent, its run and the provider's tool-call
 * id, with the person it acts for as the subject. DeepCRM binds a tool call's
 * context to the exact invocation — the delegation's `jti`, the tool name and
 * the canonical-JSON hash of the arguments — so each call gets its own
 * context; a listing, a resource or prompt read, or a Task follow-up carries
 * no tool binding.
 *
 * One more kind of call acts for nobody signed in: a data subject's own act —
 * signing up, confirming, unsubscribing — whose marketing consent the worker
 * writes at once (docs/standards/newsletter-signup-forms.md → "Consent"). It attests
 * `actor: "subject"` with the UOA organisation and team, the tool and its
 * argument hash, and no person and no delegation; DeepCRM takes it only for
 * the tools Nessie's app is allowed to call that way, in a tenant that already
 * exists.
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
  identity: { subject: string; tokenVersion: number; assuranceCredentialId?: string }
  /** The UOA organisation and team whose DeepCRM tenant the call acts in. */
  team: { externalOrgId: string; externalTeamId: string }
  /** The DeepCRM origin, e.g. `https://api.deepcrm.live`. */
  audience: string
  tool: string
  /** JSON arguments exactly as they will be sent (see `deepCrmToolArguments`). */
  args: Record<string, unknown>
  requestId: string
}

/** One DeepCRM tool call an agent makes for the person its run acts for. */
export type DeepCrmAgentToolCall = DeepCrmHumanToolCall & {
  /** The agent, its run, and the provider's tool-call id (or `approval:<id>`). */
  provenance: { agentId: string; runId: string; toolCallId: string }
}

/** One DeepCRM tool call made on a data subject's own act, with no person signed in behind it. */
export type DeepCrmSubjectToolCall = {
  /** The UOA organisation and team whose existing DeepCRM tenant the call acts in. */
  org: string
  team: string
  /** The DeepCRM origin, e.g. `https://api.deepcrm.live`. */
  audience: string
  tool: string
  /** JSON arguments exactly as they will be sent (see `deepCrmToolArguments`). */
  args: Record<string, unknown>
  requestId: string
}

/**
 * A request with no tool binding: `tools/list`, `prompts/*`, `resources/read`,
 * `tasks/*`.
 */
export type DeepCrmListCall = {
  identity: DeepCrmHumanToolCall['identity']
  team: DeepCrmHumanToolCall['team']
  audience: string
  requestId: string
}

export type DeepCrmMcpIdentityService = {
  /** `Authorization` for every DeepCRM request: Nessie's app key. */
  appCredentialHeaders: () => Record<string, string>
  /** `X-UOA-Delegation` and `X-Nessie-Context` for one tool call. */
  humanToolCallHeaders: (call: DeepCrmHumanToolCall) => Promise<Record<string, string>>
  /** An agent acting for a person: agentId/runId/toolCallId, sub = the person, bound to tool + args. */
  agentToolCallHeaders: (call: DeepCrmAgentToolCall) => Promise<Record<string, string>>
  /**
   * `X-Nessie-Context` for one tool call on a data subject's own act: `actor:
   * "subject"`, the UOA `org` and `team`, bound to tool + args, no `sub` and
   * no delegation to send beside it.
   */
  subjectToolCallHeaders: (call: DeepCrmSubjectToolCall) => Record<string, string>
  /** A human or sync context with no tool binding; an agent's names its provenance. */
  listCallHeaders: (
    call: DeepCrmListCall & {
      actor: 'human' | 'agent'
      provenance?: DeepCrmAgentToolCall['provenance']
    },
  ) => Promise<Record<string, string>>
}

/** The one person a DeepCRM call acts for, and the UOA proof the run holds for them. */
export type DeepCrmPerson = {
  userId: string
  identity: { subject: string; tokenVersion: number; organizationId: string; teamId: string;
    assuranceCredentialId?: string }
}

export type DeepCrmPersonRefusal =
  /** An agent run with no person: ticket work, a document review, an event or webhook fire. */
  | 'no_person'
  /** The run acts as someone other than the person whose identity it holds (a PA presence). */
  | 'person_mismatch'
  /** No UOA identity, or one without a token version (a local/no-IdP install, a legacy session). */
  | 'not_signed_in'
  /** The identity's active UOA organisation or team is not the connector team's. */
  | 'wrong_team'

/**
 * Who a DeepCRM call acts for (D6): the person whose UOA identity the run
 * carries, and only when the run acts as that same person. Structural facts
 * only — the actor, the effective user and the identity's active team.
 *
 * The run's person is decided first: a user actor is the person (and an
 * effective user naming somebody else is a mismatch); an agent actor's person
 * is its effective user, which a captured launch origin sets and ticket work,
 * document review and event fires do not. Only a run that has a person can
 * be asked whether that person is signed in, and for which team.
 */
export const resolveDeepCrmPerson = (
  actorContext: AuthorizedActionContext,
  team: { externalOrgId: string; externalTeamId: string },
): { person: DeepCrmPerson } | { refusal: DeepCrmPersonRefusal } => {
  const { actor, actionContext } = actorContext
  const effectiveUserId = actionContext.effectiveUserId
  let userId: string
  if (actor.actorType === 'user') {
    if (effectiveUserId && effectiveUserId !== actor.actorId) return { refusal: 'person_mismatch' }
    userId = actor.actorId
  } else if (actor.actorType === 'agent' && effectiveUserId) {
    userId = effectiveUserId
  } else {
    return { refusal: 'no_person' }
  }
  const identity = actionContext.uoaIdentity
  if (!identity || identity.tokenVersion === null || !identity.organizationId || !identity.teamId) {
    return { refusal: 'not_signed_in' }
  }
  if (identity.organizationId !== team.externalOrgId || identity.teamId !== team.externalTeamId) {
    return { refusal: 'wrong_team' }
  }
  return {
    person: {
      userId,
      identity: {
        subject: identity.subject,
        tokenVersion: identity.tokenVersion,
        assuranceCredentialId: identity.assuranceCredentialId,
        organizationId: identity.organizationId,
        teamId: identity.teamId,
      },
    },
  }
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
    call: Pick<DeepCrmListCall, 'identity' | 'team'>,
    audience: string,
    nowSeconds: number,
  ): Promise<{ token: string; jti: string }> => {
    // One delegation per audience, person, credential epoch and UOA team.
    const key = [
      audience, call.identity.subject, call.identity.tokenVersion,
      call.team.externalOrgId, call.team.externalTeamId, call.identity.assuranceCredentialId ?? '',
    ].join('\n')
    const cached = delegations.get(key)
    if (cached && cached.expiresAt - DELEGATION_CACHE_SKEW_SECONDS > nowSeconds) {
      await resolveUoaAssuranceReference({ ...call.identity, organizationId: call.team.externalOrgId,
        teamId: call.team.externalTeamId, clientDomain: settings.sourceDomain }, settings.assuranceResolver)
      return cached
    }
    const subjectToken = await createUoaSubjectAssertion(settings, {
      organizationId: call.team.externalOrgId,
      subject: call.identity.subject,
      teamId: call.team.externalTeamId,
      tokenVersion: call.identity.tokenVersion,
      assuranceCredentialId: call.identity.assuranceCredentialId,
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

  /**
   * The delegation and the signed context for one request. `claims` are what
   * distinguishes the call: who acts (`actor: "human"`, or the agent
   * provenance) and, for a tool call, its binding.
   */
  const signedHeaders = async (
    call: DeepCrmListCall,
    claims: Record<string, unknown>,
  ): Promise<Record<string, string>> => {
    const audience = new URL(call.audience).origin
    const nowSeconds = Math.floor(now() / 1000)
    const delegation = await delegationFor(call, audience, nowSeconds)
    const context = signWithUoaConfigKey(settings, {
      iss: `https://${settings.sourceDomain}`,
      aud: audience,
      sub: call.identity.subject,
      ...claims,
      requestId: call.requestId,
      delegation_jti: delegation.jti,
      iat: nowSeconds,
      exp: nowSeconds + CONTEXT_TTL_SECONDS,
      jti: randomUUID(),
    })
    return { 'X-UOA-Delegation': delegation.token, 'X-Nessie-Context': context }
  }

  const toolBinding = (call: DeepCrmHumanToolCall) => ({
    tool: call.tool,
    args_sha256: deepCrmArgumentsSha256(call.args),
  })

  const subjectToolCallHeaders = (call: DeepCrmSubjectToolCall): Record<string, string> => {
    if (!call.org || !call.team) throw new Error('A subject’s DeepCRM call names its UOA organisation and team.')
    const audience = new URL(call.audience).origin
    const nowSeconds = Math.floor(now() / 1000)
    return {
      'X-Nessie-Context': signWithUoaConfigKey(settings, {
        iss: `https://${settings.sourceDomain}`,
        aud: audience,
        actor: 'subject',
        org: call.org,
        team: call.team,
        tool: call.tool,
        args_sha256: deepCrmArgumentsSha256(call.args),
        requestId: call.requestId,
        iat: nowSeconds,
        exp: nowSeconds + CONTEXT_TTL_SECONDS,
        jti: randomUUID(),
      }),
    }
  }

  return {
    appCredentialHeaders: () => ({ Authorization: `Bearer ${input.appKey}` }),
    subjectToolCallHeaders,
    humanToolCallHeaders: (call) =>
      signedHeaders(call, { actor: 'human', ...toolBinding(call) }),
    // No `actor` claim: DeepCRM requires all three provenance ids exactly
    // when it is absent, and refuses a human context that names an agent.
    agentToolCallHeaders: (call) =>
      signedHeaders(call, { ...call.provenance, ...toolBinding(call) }),
    listCallHeaders: (call) => {
      if (call.actor === 'agent' && !call.provenance) {
        return Promise.reject(new Error('An agent\'s DeepCRM request names its agent, run and tool call.'))
      }
      if (call.actor === 'human' && call.provenance) {
        return Promise.reject(new Error('A person\'s DeepCRM request names no agent or run.'))
      }
      const request = { identity: call.identity, team: call.team, audience: call.audience, requestId: call.requestId }
      return signedHeaders(request, call.provenance ? { ...call.provenance } : { actor: 'human' })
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
  options: { assuranceResolver?: UoaAssuranceResolver; fetchImpl?: UoaExchangeFetch; now?: () => number } = {},
): DeepCrmMcpIdentityService | null => {
  const appKey = envValue(env, DEEPCRM_MCP_CREDENTIAL_REF)
  if (!appKey) return null
  assertAppKey(env, appKey)
  const settings = loadUoaDelegatedIdentitySettings(env)
  if (!settings) return null
  return createDeepCrmMcpIdentityService({ appKey, settings: { ...settings,
    assuranceResolver: options.assuranceResolver }, ...options })
}
