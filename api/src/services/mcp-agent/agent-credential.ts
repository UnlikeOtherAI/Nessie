import { readMcpAccessPolicy } from './access-inheritance.js'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type {
  AgentAccessCredential,
  AgentAccessScope,
  PrismaClient,
} from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  UoaSessionIdentitySchema,
  type AuthorizedActionContext,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { DelegatedCredentialAuthorityError, readDelegatedCredentialAuthority,
  type DelegatedCredentialAuthorityDb } from '../uoa-delegated-credential-authority.js'
import { agentGrantRequestId, issueAgentConnectionGrant, type AgentGrantDeps } from './agent-connection-grant.js'

/**
 * The credential an agent presents to the MCP endpoint.
 *
 * Deliberately the same shape as `VoiceDeviceCredential`: an opaque,
 * prefix-recognised token, hashed at rest, carrying its granting human's tenant
 * scope and token generation, refused outside its own routes. That is this
 * codebase's answer to "a non-browser client needs a scoped, revocable
 * credential", and a second shape would be a second thing to reason about.
 *
 * What it is NOT is an identity. It names a human, and every tool call runs as
 * that human against the same service functions the HTTP routes call — so an
 * agent can never reach anything its granting human could not reach by
 * clicking. The scopes narrow that reach; they never widen it.
 */

/**
 * `nag1_` — Nessie AGent, v1. Distinct from the voice prefix (`nvc1_`) so the
 * global hook can tell which verifier owns a bearer without trying each in
 * turn, and so a credential presented to the wrong surface fails with an error
 * that names the actual problem.
 */
export const AGENT_CREDENTIAL_PREFIX = 'nag1_'

const TOKEN_BYTES = 32

/** Local maximum. Captured UOA assurance can impose an earlier expiry. */
export const AGENT_CREDENTIAL_TTL_MS = 90 * 24 * 60 * 60_000

export const hashAgentCredential = (token: string): string =>
  createHash('sha256').update(token).digest('hex')

export const isAgentCredentialToken = (token: string): boolean =>
  token.startsWith(AGENT_CREDENTIAL_PREFIX)

/**
 * `nagr1_` — the refresh token an OAuth client holds beside its access token.
 * Its own prefix so the global hook never mistakes it for a bearer: presented
 * on `/mcp` it is simply not an agent credential, and it only ever means
 * anything to the token endpoint.
 */
export const AGENT_REFRESH_TOKEN_PREFIX = 'nagr1_'

/**
 * One hour. An OAuth client refreshes on its own, so the bearer it sends on
 * every call can be short-lived (OAuth 2.1 §7.1) while the grant the person
 * agreed to keeps its date in `expiresAt`.
 */
export const AGENT_ACCESS_TOKEN_TTL_MS = 60 * 60_000

export const generateAgentCredentialToken = (): string =>
  `${AGENT_CREDENTIAL_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`

export const generateAgentRefreshToken = (): string =>
  `${AGENT_REFRESH_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`

/** Enough to tell two credentials apart in a list without holding either secret. */
export const agentCredentialTokenPrefix = (token: string): string =>
  token.slice(0, AGENT_CREDENTIAL_PREFIX.length + 6)

/** When an access token minted now stops working: an hour, never past the grant. */
export const agentAccessExpiry = (grantExpiresAt: Date, now = Date.now()): Date =>
  new Date(Math.min(now + AGENT_ACCESS_TOKEN_TTL_MS, grantExpiresAt.getTime()))

export type MintedAgentCredential = {
  credential: AgentAccessCredential
  /** Present for an OAuth client only, and returned exactly once, like `token`. */
  refreshToken?: string
  /** The only moment this value exists outside the agent that receives it. */
  token: string
}

export const mintAgentAccessCredential = async (
  prisma: DelegatedCredentialAuthorityDb & Pick<PrismaClient, 'agentAccessCredential'>,
  input: {
    resourceOrigin?: string | null
    resourceTeamId?: string | null
    allTeams?: boolean
    teamAvatarUpload?: boolean
    label: string
    /**
     * The OAuth client a credential from the authorization-code grant is
     * issued to. Present, the access token is short-lived and a refresh token
     * is minted beside it; absent (the device grant), the one token lives
     * until the grant expires.
     */
    oauthClientId?: string
    /** A device-grant client that asked for refresh tokens; OAuth clients always refresh. */
    refreshable?: boolean
    /** Issues the UOA agent connection grant a refreshing credential lives on. */
    grant?: { deps: AgentGrantDeps; approvalId: string }
    organizationId: string
    projectId: string
    scopes: AgentAccessScope[]
    teamId: string | null
    ttlMs?: number
    /** The approving human's UOA workspace, when their session carried one. */
    uoaIdentity?: unknown
    userId: string
  },
  authorize = authorizeUoaRequest,
): Promise<MintedAgentCredential> => {
  const authority = await readDelegatedCredentialAuthority(prisma, {
    organizationId: input.organizationId, teamId: input.teamId, userId: input.userId, identity: input.uoaIdentity,
  }, authorize)
  if (authority.status !== 'allowed') throw new DelegatedCredentialAuthorityError(authority.status === 'unavailable'
    ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'UOA_DELEGATION_REQUIRED')

  const token = generateAgentCredentialToken()
  const refreshes = Boolean(input.oauthClientId || input.refreshable)
  const refreshToken = refreshes ? generateAgentRefreshToken() : undefined
  const credentialId = input.grant ? agentGrantRequestId(input.grant.approvalId, 'mcp-credential') : randomUUID()
  // A refreshing connection lives on a UOA grant that only its own use keeps alive; anything else
  // stays bound to the approver's sign-in deadline.
  const granted = (refreshes || input.allTeams) && input.grant && authority.identity
    ? await issueAgentConnectionGrant(prisma, input.grant.deps, { identity: authority.identity,
      approvalId: input.grant.approvalId, connectionId: credentialId, allTeams: input.allTeams,
      teamAvatarUpload: input.teamAvatarUpload })
    : null
  if (input.teamAvatarUpload && !granted) throw new DelegatedCredentialAuthorityError('UOA_DELEGATION_REQUIRED')
  if (input.allTeams && authority.identity && !granted) throw new DelegatedCredentialAuthorityError('UOA_AUTHORIZATION_UNAVAILABLE')
  const uoaIdentity = granted?.identity ?? authority.identity
  const expiresAt = granted?.expiresAt ?? new Date(Math.min(Date.now() + (input.ttlMs ?? AGENT_CREDENTIAL_TTL_MS),
    authority.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY))
  const credential = await prisma.agentAccessCredential.create({
    data: {
      id: credentialId, resourceTeamId: input.resourceTeamId ?? null, resourceOrigin: input.resourceOrigin ?? null,
      allTeams: input.allTeams === true,
      expiresAt,
      label: input.label,
      organizationId: input.organizationId,
      projectId: input.projectId,
      scopes: input.scopes,
      teamId: input.teamId,
      tokenHash: hashAgentCredential(token),
      // Enough to tell two credentials apart in a list without holding either
      // secret; never enough to reconstruct one.
      tokenPrefix: agentCredentialTokenPrefix(token),
      tokenVersion: authority.tokenVersion,
      ...(refreshToken
        ? { accessExpiresAt: agentAccessExpiry(expiresAt), refreshTokenHash: hashAgentCredential(refreshToken),
          ...(input.oauthClientId ? { oauthClientId: input.oauthClientId } : {}) }
        : {}),
      ...(uoaIdentity ? { uoaIdentity } : {}),
      userId: input.userId,
    },
  })

  return { credential, token, ...(refreshToken ? { refreshToken } : {}) }
}

/**
 * The stored UOA workspace, if it still matches the contract.
 *
 * Returns undefined rather than throwing: a credential whose captured identity
 * has gone malformed should still read boards, and the paths that genuinely
 * need the identity fail closed on their own.
 */
export const replayableUoaIdentity = (
  stored: unknown,
): UoaSessionIdentity | undefined => {
  if (stored === null || stored === undefined) return undefined
  const parsed = UoaSessionIdentitySchema.safeParse(stored)
  return parsed.success ? parsed.data : undefined
}

/** Independently approved team proofs can establish liveness for a session-bound device. */
export function connectionAuthorityOptions(prisma: PrismaClient, credential: AgentAccessCredential & {
  _count?: { teams: number }
}, targetTeamId?: string) {
  const expanded = (credential._count?.teams ?? 0) > 0
  return {
    connectionOnly: credential.allTeams || expanded,
    readAdditionalGrantIds: expanded && !credential.allTeams ? async () => {
      const rows = await prisma.agentAccessCredentialTeam.findMany({
        where: { credentialId: credential.id }, select: { teamId: true, uoaIdentity: true },
      })
      return rows.flatMap(row => {
        const identity = replayableUoaIdentity(row.uoaIdentity)
        if (targetTeamId && row.teamId !== targetTeamId && identity?.teamId !== targetTeamId) return []
        return identity?.assuranceCredentialId ?? []
      })
    } : undefined,
  }
}

export type AgentCredentialRejection =
  | 'AGENT_CREDENTIAL_INVALID'
  | 'AGENT_CREDENTIAL_EXPIRED'
  | 'AGENT_CREDENTIAL_REVOKED'
  | 'UOA_AUTHORIZATION_UNAVAILABLE'

export type AgentCredentialVerification =
  | {
      actorContext: AuthorizedActionContext
      credential: AgentAccessCredential
      hasAdditionalTeams: boolean
      ok: true
      inheritanceEnabled: boolean
      scopes: AgentAccessScope[]
    }
  | { code: AgentCredentialRejection; message: string; ok: false }

type CredentialState =
  | { ok: true; credential: AgentAccessCredential & { _count: { teams: number } };
    policy: Awaited<ReturnType<typeof readMcpAccessPolicy>> }
  | Extract<AgentCredentialVerification, { ok: false }>

/** Shared by bearer admission and transaction-time checks of an already admitted call. */
export const readAgentCredentialState = async (
  prisma: Pick<PrismaClient, 'agentAccessCredential' | 'user'>,
  where: { tokenHash: string; id?: never } | { id: string; tokenHash?: never },
): Promise<CredentialState> => {
  const credential = await prisma.agentAccessCredential.findUnique({
    where, include: { _count: { select: { teams: true } } },
  })
  if (!credential) {
    return {
      code: 'AGENT_CREDENTIAL_INVALID',
      message: 'Invalid agent credential',
      ok: false,
    }
  }
  // Keep bearer comparisons constant-time even if the digest lookup ever becomes a scan.
  if (where.tokenHash
    && !timingSafeEqual(Buffer.from(credential.tokenHash, 'hex'), Buffer.from(where.tokenHash, 'hex'))
  ) {
    return {
      code: 'AGENT_CREDENTIAL_INVALID',
      message: 'Invalid agent credential',
      ok: false,
    }
  }

  if (credential.revokedAt) {
    return {
      code: 'AGENT_CREDENTIAL_REVOKED',
      message: 'Agent credential revoked',
      ok: false,
    }
  }
  if (credential.expiresAt.getTime() <= Date.now()) {
    return {
      code: 'AGENT_CREDENTIAL_EXPIRED',
      message: 'Agent credential expired',
      ok: false,
    }
  }
  // An OAuth client's access token lapses hourly while its grant lives on; the
  // 401 this produces is what tells the client to use its refresh token.
  if (credential.accessExpiresAt && credential.accessExpiresAt.getTime() <= Date.now()) {
    return {
      code: 'AGENT_CREDENTIAL_EXPIRED',
      message: 'Access token expired; refresh it',
      ok: false,
    }
  }

  return { ok: true, credential, policy: await readMcpAccessPolicy(prisma, credential) }
}

/**
 * Verify a presented credential and resolve who it acts as.
 *
 * Every liveness fact is re-read here rather than trusted from the token,
 * because revoking a credential, deactivating the member, and forcing a
 * sign-out all have to take effect on the next call rather than at expiry.
 */
export const verifyAgentAccessCredential = async (
  prisma: PrismaClient,
  token: string,
  authorize = authorizeUoaRequest,
  grantDeps?: AgentGrantDeps,
  targetTeamId?: string,
): Promise<AgentCredentialVerification> => {
  const state = await readAgentCredentialState(prisma, { tokenHash: hashAgentCredential(token) })
  return authorizeAgentCredentialState(prisma, state, authorize, grantDeps, targetTeamId)
}

export const authorizeAgentCredentialState = async (
  prisma: PrismaClient, state: CredentialState, authorize = authorizeUoaRequest,
  grantDeps?: AgentGrantDeps, targetTeamId?: string,
): Promise<AgentCredentialVerification> => {
  if (!state.ok) return state
  const { credential } = state
  const authority = await readDelegatedCredentialAuthority(prisma, {
    userId: credential.userId, organizationId: credential.organizationId, teamId: credential.teamId,
    identity: credential.uoaIdentity, tokenVersion: credential.tokenVersion,
    ...connectionAuthorityOptions(prisma, credential, targetTeamId),
    ...(grantDeps ? { grant: { deps: grantDeps, touch: false } } : {}),
  }, authorize)
  if (authority.status !== 'allowed') {
    return { code: authority.status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'AGENT_CREDENTIAL_REVOKED',
      message: authority.status === 'unavailable'
        ? 'UnlikeOtherAI could not verify your access. Please retry.' : 'Agent credential revoked', ok: false }
  }
  const { identity: uoaIdentity, role, teamRoles } = authority
  // A grant-backed connection's deadline follows UOA's idle clock, forward only.
  if (authority.expiresAt && authority.expiresAt.getTime() > credential.expiresAt.getTime()) {
    await slideAgentCredentialExpiry(prisma, credential.id, authority.expiresAt)
  }

  return {
    // Parsed, never cast. This context reaches the same authorization and
    // attribution code an ordinary session's does, and a hand-built literal
    // that merely satisfies TypeScript is how a required field goes missing
    // without anything failing.
    actorContext: AuthorizedActionContextSchema.parse({
      actionContext: {
        // The actor below is the human, which is the whole design and also the
        // whole problem for a reader of the audit log: nothing in it separates
        // a task their paired agent moved from one they moved themselves.
        // Carrying the credential here is what `emitAuditEvent` stamps, and
        // what a credential-opened approval is pinned to, without every tool
        // having to remember to do it.
        agentCredentialId: credential.id,
        effectiveUserId: credential.userId,
        uoaTeamRoles: teamRoles,
        requestId: randomUUID(),
        // Replayed so background work this call starts — an embedding job for a
        // document the agent just wrote — can sign as the person who approved
        // the pairing. Re-verified downstream against the live account link
        // exactly as a session's is, so this is replay, not a second source of
        // truth. Admission refuses malformed or missing bound proof.
        ...(uoaIdentity ? { uoaIdentity } : {}),
      },
      actor: {
        actorId: credential.userId,
        actorType: 'user',
        // Live membership, never anything the credential carries, so a
        // demotion takes effect on the next call.
        roles: role ? [role] : [],
      },
      tenant: {
        organizationId: credential.organizationId,
        projectId: credential.projectId,
        // Omitted rather than null when the granting session had no team: the
        // tenant contract treats an absent team as "not scoped to one", and a
        // null is a different claim the schema rightly refuses.
        ...(credential.teamId ? { teamId: credential.teamId } : {}),
      },
    }),
    credential,
    hasAdditionalTeams: (credential._count?.teams ?? 0) > 0,
    ok: true,
    // Read the policy after UOA answers, so a change made meanwhile applies to this call.
    ...await readMcpAccessPolicy(prisma, credential),
  }
}

/** Moves a grant-backed credential's deadline to UOA's answer; never backwards. */
export const slideAgentCredentialExpiry = async (
  prisma: Pick<PrismaClient, 'agentAccessCredential'>, credentialId: string, expiresAt: Date,
): Promise<void> => {
  await prisma.agentAccessCredential.updateMany({
    where: { id: credentialId, revokedAt: null, expiresAt: { lt: expiresAt } },
    data: { expiresAt },
  })
}

/** Records use, so an operator can see which agents are actually live. */
export const touchAgentAccessCredential = async (
  prisma: PrismaClient,
  credentialId: string,
): Promise<void> => {
  await prisma.agentAccessCredential.updateMany({
    data: { lastUsedAt: new Date() },
    where: { id: credentialId, revokedAt: null },
  })
}

export const revokeAgentAccessCredential = async (
  prisma: PrismaClient,
  input: { credentialId: string; organizationId: string },
): Promise<boolean> => {
  const revoked = await prisma.agentAccessCredential.updateMany({
    data: { revokedAt: new Date() },
    where: {
      id: input.credentialId,
      organizationId: input.organizationId,
      revokedAt: null,
    },
  })
  return revoked.count > 0
}
