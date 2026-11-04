import { createPublicKey, randomUUID, verify as verifySignature, type KeyObject } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import {
  parseMemoryGrant,
  memoryGrantOriginalCredential,
  rememberCanonicalJson,
  rememberRequestHash,
  type RememberConnection,
  type RememberFetch,
} from '@nessie/memory'
import {
  prepareActorHumanAuthority, consumeActorHumanAuthority, matchesCapturedHumanAuthority,
  type HumanAuthorityAdmission,
  safeFetch,
  signWithUoaConfigKey,
} from '@nessie/runtime'
import {
  RememberAdmissionAuthoritySchema, parseOrganizationId, parseTeamId,
  RememberSourceDecisionSchema,
  type AuthorizedActionContext,
  type RememberCohort,
  type RememberSource,
  type RememberSourceAuthorizationRequest,
  type RememberSourceDecision,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import {
  memoryCohortWritable,
  resolveMemoryAgentAuthority,
  resolveMemoryReadableScopeKeys,
  sourcesReadable,
  type MemoryGatePool,
} from './memory-gate.js'

/**
 * Nessie's answer to the memory service's one question — "may this person
 * open these sources?" — for the requests that read or change a whole memory
 * (inspect, edit, forget and the connection check; search and the card filter
 * by the readable places instead and make no callback).
 *
 * It is the same gate as the Memories view (`resolveMemoryReadableScopeKeys`),
 * asked for the person the request was made as. Nothing is stored: the
 * binding Remember echoes is the one Nessie signed into that request's memory
 * context, so it already names the person, their team, the agent and — for a
 * write — the one change they asked for (`memoryEditGrant`,
 * `memoryForgetGrant`). Remember's own signature on the callback proves it is
 * Remember asking; its 30-second lifetime is the replay window
 * (docs/standards/agent-memories.md → "The source callback").
 */

export class MemorySourceAuthorityError extends Error {
  constructor(readonly status: 403 | 503, readonly code: string) {
    super(code)
    this.name = 'MemorySourceAuthorityError'
  }
}

const denied = (code: string) => new MemorySourceAuthorityError(403, code)
const unavailable = (code: string) => new MemorySourceAuthorityError(503, code)

const CLOCK_SKEW_SECONDS = 5
const DECISION_TTL_SECONDS = 30
const KEY_CACHE_MS = 5 * 60_000
const KEY_REFRESH_COOLDOWN_MS = 10_000

export type RememberKeyResolver = (kid: string) => Promise<KeyObject | null>

/**
 * Remember's published signing keys, from the configured origin only — a
 * token never names where its key lives. Cached briefly; an unknown key id
 * refetches at most once per cooldown.
 */
export const createRememberKeyResolver = (
  origin: string,
  fetchImpl: RememberFetch = (url, init) => safeFetch(url, init, { maxRedirects: 0 }),
  now: () => number = Date.now,
): RememberKeyResolver => {
  let cache: { fetchedAt: number; keys: Map<string, KeyObject> } | null = null
  const load = async (): Promise<Map<string, KeyObject>> => {
    let body: { keys?: unknown }
    try {
      const response = await fetchImpl(`${origin}/.well-known/jwks.json`, { signal: AbortSignal.timeout(5_000) })
      if (!response.ok) throw new Error(`status ${response.status}`)
      body = await response.json() as { keys?: unknown }
    } catch {
      throw unavailable('remember_keys_unavailable')
    }
    const keys = new Map<string, KeyObject>()
    for (const jwk of Array.isArray(body.keys) ? body.keys as Record<string, unknown>[] : []) {
      if (jwk?.kty !== 'RSA' || typeof jwk.kid !== 'string' || !jwk.kid) continue
      if (keys.has(jwk.kid)) throw unavailable('remember_keys_conflict')
      try {
        keys.set(jwk.kid, createPublicKey({ format: 'jwk', key: jwk as never }))
      } catch {
        // A key this runtime cannot read verifies nothing.
      }
    }
    cache = { fetchedAt: now(), keys }
    return keys
  }
  return async (kid) => {
    const fresh = cache && now() - cache.fetchedAt < KEY_CACHE_MS ? cache : null
    if (fresh?.keys.has(kid)) return fresh.keys.get(kid)!
    if (cache && now() - cache.fetchedAt < KEY_REFRESH_COOLDOWN_MS) return null
    return (await load()).get(kid) ?? null
  }
}

const decodeSegment = (segment: string | undefined): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(Buffer.from(segment ?? '', 'base64url').toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Falls through to the refusal below.
  }
  throw denied('source_request_malformed')
}

/**
 * Verifies Remember's `X-Remember-Source-Request` proof: its RS256 signature
 * by a key Remember publishes, issued by Remember for this Nessie, for this
 * exact request body and person, at most 30 seconds old.
 */
export const verifyRememberSourceRequest = async (
  token: unknown,
  request: RememberSourceAuthorizationRequest,
  input: { connection: RememberConnection; now?: () => number; resolveKey: RememberKeyResolver },
): Promise<void> => {
  if (typeof token !== 'string' || !token || token.length > 16_384) throw denied('source_request_unsigned')
  const [header, payload, signature] = token.split('.')
  if (!header || !payload || !signature || token.split('.').length !== 3) throw denied('source_request_malformed')
  const protectedHeader = decodeSegment(header)
  if (protectedHeader.alg !== 'RS256' || protectedHeader.typ !== 'JWT'
    || typeof protectedHeader.kid !== 'string' || !protectedHeader.kid) throw denied('source_request_header')
  const key = await input.resolveKey(protectedHeader.kid)
  if (!key) throw denied('source_request_key_unknown')
  const valid = verifySignature('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url'))
  if (!valid) throw denied('source_request_signature')
  const claims = decodeSegment(payload)
  const { requestHash, ...body } = request
  const seconds = Math.floor((input.now ?? Date.now)() / 1000)
  if (requestHash !== rememberRequestHash(body) || claims.requestHash !== requestHash
    || claims.iss !== input.connection.origin || claims.aud !== input.connection.nessieIssuer
    || claims.sub !== request.binding.subject
    || typeof claims.jti !== 'string' || !claims.jti
    || !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp)) throw denied('source_request_claims')
  const issuedAt = claims.iat as number
  const expiresAt = claims.exp as number
  if (issuedAt > seconds + CLOCK_SKEW_SECONDS || expiresAt <= seconds || expiresAt <= issuedAt
    || expiresAt - issuedAt > DECISION_TTL_SECONDS) throw denied('source_request_expired')
}

export type MemorySourceAuthorityDeps = {
  connection: RememberConnection
  humanAuthority?: HumanAuthorityAdmission
  now?: () => number
  pool: MemoryGatePool
  prisma: PrismaClient
  /** The readable places (`resolveMemoryReadableScopeKeys`); replaced only in tests. */
  readableScopeKeys?: (input: { agentId: string; teamId: string; userId: string }) => Promise<string[]>
  /** The agent page's Save authority; replaced only in tests. */
  agentAuthority?: (input: { agentId: string; teamId: string; userId: string }) => Promise<{ canEdit: boolean }>
}

/** Decides one source-authorization request for the person its binding names. */
export const decideMemorySources = async (
  deps: MemorySourceAuthorityDeps,
  request: RememberSourceAuthorizationRequest,
): Promise<RememberSourceDecision> => {
  const { binding } = request
  const organizationId = binding.localOrganizationId
  const teamId = binding.localTeamId
  const credentialId = memoryGrantOriginalCredential(binding.grantId)
  if (!credentialId || !deps.humanAuthority) throw denied('original_authority_required')
  // Stable reference only: an account-link epoch or a later login cannot supply this proof.
  const principal = await deps.prisma.user.findUnique({ where: { uoaSub: binding.subject }, select: { id: true } })
  if (!principal) throw denied('person_unknown')
  // Their team: the local team that is exactly this UOA organisation and team.
  const team = await deps.prisma.team.findFirst({
    select: { externalOrgId: true, externalTeamId: true },
    where: { id: teamId, project: { organizationId } },
  })
  if (!team || team.externalOrgId !== binding.organizationId || team.externalTeamId !== binding.teamId) {
    throw denied('team_mismatch')
  }
  const uoaIdentity: UoaSessionIdentity = {
    organizationId: binding.organizationId,
    subject: binding.subject,
    teamId: binding.teamId,
    tokenVersion: binding.tokenVersion,
    assuranceCredentialId: credentialId,
  }
  const userId = principal.id
  const source: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: [] },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) },
    actionContext: { requestId: binding.requestId, uoaIdentity } }
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, source, { fresh: true })
  if (!prepared.actorContext) throw prepared.decision.status === 'unavailable'
    ? unavailable('uoa_unavailable') : denied('access_revoked')
  const consumed = await consumeActorHumanAuthority(deps.prisma, prepared.actorContext)
  if (consumed.status !== 'allowed') throw consumed.status === 'unavailable'
    ? unavailable('uoa_unavailable') : denied('access_revoked')
  const live = { entitlements: consumed.entitlements }
  if (live.entitlements.kind !== 'uoa' || !live.entitlements.teamIds.includes(teamId)) throw denied('team_left')

  const readable = new Set(deps.readableScopeKeys
    ? await deps.readableScopeKeys({ agentId: binding.agentId, teamId, userId })
    : await resolveMemoryReadableScopeKeys(deps.prisma, deps.pool, {
      agentId: binding.agentId,
      entitlements: live.entitlements,
      organizationId,
      teamId,
      uoaIdentity,
      userId,
    }))
  const cohortFits = (cohort: RememberCohort): boolean =>
    cohort.organizationId === binding.organizationId && cohort.teamId === binding.teamId
    && (cohort.scope === 'shared' || cohort.subject === binding.subject)
  if (request.cohort && !cohortFits(request.cohort)) throw denied('cohort_mismatch')

  const allowed = new Map<string, RememberSource>()
  for (const source of request.sources) {
    if (source.scopeKey && readable.has(source.scopeKey)) allowed.set(rememberCanonicalJson(source), source)
  }
  const allowedRevisionIds: string[] = []
  for (const row of request.revisionSources) {
    if (!cohortFits(row.cohort) || !sourcesReadable(row.sources, readable)) continue
    allowedRevisionIds.push(row.revisionId)
    for (const source of row.sources) allowed.set(rememberCanonicalJson(source), source)
  }

  // The one write the person asked for, when they may make it.
  const intent = parseMemoryGrant(binding.grantId)
  // What a run learned is admitted as the person who asked, into a cohort that
  // fits them, from sources they may open (the allowed sources above): no
  // Save authority, because nobody edits an agent by being remembered.
  const run = binding.runId ? await deps.prisma.run.findFirst({ where: {
    id: binding.runId, agentId: binding.agentId, agent: { organizationId } },
  select: { authorizationOrigin: true, authorityCapturePending: true } }) : null
  const originalRun = Boolean(run && !run.authorityCapturePending
    && matchesCapturedHumanAuthority(run.authorizationOrigin, prepared.actorContext))
  const learnable = intent.kind === 'learn' && binding.operation === 'memory.write'
    && request.cohort !== null && cohortFits(request.cohort) && originalRun
    && request.sources.length > 0 && request.sources.every((source) => source.scopeKey && readable.has(source.scopeKey))
  const writable = learnable || (binding.operation === 'memory.write' && request.cohort !== null
    && intent.kind !== 'read' && intent.kind !== 'learn'
    && await memoryCohortWritable(request.cohort, {
      agentAuthority: () => deps.agentAuthority
        ? deps.agentAuthority({ agentId: binding.agentId, teamId, userId })
        : resolveMemoryAgentAuthority(deps.prisma, {
          agentId: binding.agentId, entitlements: live.entitlements, organizationId, teamId, uoaIdentity, userId,
        }),
      agentId: binding.agentId,
      identity: uoaIdentity,
    }))
  const admission = writable && (intent.kind === 'edit' || intent.kind === 'learn' || intent.kind === 'reliability')
    ? RememberAdmissionAuthoritySchema.safeParse(intent.kind !== 'learn'
      ? {
        approvalRef: null,
        explicitSubjectInstruction: false,
        markdownHash: intent.markdownHash,
        // A person's correction is saved as a draft: unverified, never activated here.
        mayActivate: intent.kind === 'reliability',
        mayEdit: true,
        risk: intent.risk,
        role: intent.role,
        support: 'unverified',
      }
      : {
        approvalRef: null,
        // A person's stated preference is their own instruction about themselves.
        explicitSubjectInstruction: intent.role === 'preference' && request.cohort?.scope === 'personal',
        markdownHash: intent.markdownHash,
        // Learning a procedure is evidence, not a human reliability decision.
        mayActivate: !['procedure', 'template', 'example'].includes(intent.role),
        mayEdit: true,
        risk: intent.risk,
        role: intent.role,
        support: 'supported',
      })
    : null
  if (admission && !admission.success) throw denied('edit_malformed')

  const seconds = Math.floor((deps.now ?? Date.now)() / 1000)
  const final = await consumeActorHumanAuthority(deps.prisma, prepared.actorContext)
  if (final.status !== 'allowed') throw final.status === 'unavailable'
    ? unavailable('uoa_unavailable') : denied('access_revoked')
  return RememberSourceDecisionSchema.parse({
    admission: admission?.success ? admission.data : null,
    allowedRevisionIds,
    allowedSources: [...allowed.values()],
    binding,
    checkedAt: seconds - CLOCK_SKEW_SECONDS,
    cohort: request.cohort,
    expiresAt: seconds + DECISION_TTL_SECONDS,
    mayForget: writable && intent.kind === 'forget',
    // The configured embedding processor may index what this person may open:
    // no separate consent (docs/standards/agent-memories.md).
    mayProcess: request.processorId === 'jina',
    processorId: request.processorId,
    requestHash: request.requestHash,
    verificationHash: null,
  })
}

/** The signed `{ decisionToken }` body Remember verifies against Nessie's JWKS. */
export const signMemorySourceDecision = (
  connection: RememberConnection,
  decision: RememberSourceDecision,
  now: () => number = Date.now,
): string => {
  const seconds = Math.floor(now() / 1000)
  return signWithUoaConfigKey(connection.signing, {
    aud: connection.origin,
    decision,
    exp: decision.expiresAt,
    iat: seconds - CLOCK_SKEW_SECONDS,
    iss: connection.nessieIssuer,
    jti: randomUUID(),
    sub: decision.binding.subject,
  })
}
