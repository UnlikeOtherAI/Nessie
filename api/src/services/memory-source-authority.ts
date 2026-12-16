import { hasTeamPractice } from './team-practice-authority.js'
import type { PrismaClient } from '@prisma/client'
import {
  MEMORY_PAIRING_PROBE,
  parseMemoryGrant,
  memoryGrantOriginalCredential,
  rememberCanonicalJson,
  rememberRequestHash,
  RememberSourceProofError,
  signRememberSourceDecision,
  verifyRememberSourceProof,
  type RememberConnection,
} from '@nessie/memory'
import {
  prepareActorHumanAuthority, consumeActorHumanAuthority, matchesCapturedHumanAuthority,
  type HumanAuthorityAdmission,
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
 * `memoryForgetGrant`). The callback is signed with the secret the two
 * services share, which proves it is Remember asking; its 30-second lifetime
 * is the replay window (docs/standards/agent-memories.md → "The source
 * callback").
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

/**
 * Verifies Remember's `X-Remember-Source-Request` proof: signed with the
 * secret the two services share, issued by Remember for this Nessie, for this
 * exact request and its binding's subject, and at most 30 seconds old.
 */
export const verifyRememberSourceRequest = (
  token: unknown,
  request: RememberSourceAuthorizationRequest,
  input: { connection: RememberConnection; now?: () => number },
): void => {
  let proof
  try {
    proof = verifyRememberSourceProof(input.connection, token, {
      maxLifetimeSeconds: DECISION_TTL_SECONDS, ...(input.now ? { now: input.now } : {}),
    })
  } catch (error) {
    if (error instanceof RememberSourceProofError) throw denied(`source_request_${error.reason}`)
    throw error
  }
  const { requestHash, ...body } = request
  if (requestHash !== rememberRequestHash(body) || proof.requestHash !== requestHash
    || proof.subject !== request.binding.subject) throw denied('source_request_claims')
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
  // The pairing check asks as Nessie itself. It names no person and nothing to
  // read, and its answer allows nothing: it proves the two services reach and
  // verify each other, and discloses no memory.
  if (parseMemoryGrant(binding.grantId).kind === 'probe') {
    if (binding.subject !== MEMORY_PAIRING_PROBE || binding.operation !== 'memory.read' || request.cohort !== null
      || request.sources.length > 0 || request.revisionSources.length > 0) throw denied('probe_malformed')
    const seconds = Math.floor((deps.now ?? Date.now)() / 1000)
    return RememberSourceDecisionSchema.parse({
      admission: null, allowedRevisionIds: [], allowedSources: [], binding,
      checkedAt: seconds - CLOCK_SKEW_SECONDS, cohort: null, expiresAt: seconds + DECISION_TTL_SECONDS,
      mayForget: false, mayProcess: false, processorId: request.processorId,
      requestHash: request.requestHash, verificationHash: null,
    })
  }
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
    && !(intent.kind === 'edit' && await hasTeamPractice(deps.prisma, organizationId, teamId,
      [...request.sources, ...request.revisionSources.flatMap(row => row.sources)]))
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

/** The signed `{ decisionToken }` body Remember verifies with the secret the two services share. */
export const signMemorySourceDecision = (
  connection: RememberConnection,
  decision: RememberSourceDecision,
  now: () => number = Date.now,
): string => {
  const seconds = Math.floor(now() / 1000)
  return signRememberSourceDecision(connection, {
    decision,
    expiresAt: decision.expiresAt,
    issuedAt: seconds - CLOCK_SKEW_SECONDS,
    subject: decision.binding.subject,
  })
}
