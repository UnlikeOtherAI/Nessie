import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AgentAccessCredential, AgentAccessScope, PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { DelegatedCredentialAuthorityError, readDelegatedCredentialAuthority,
  type DelegatedCredentialAuthorityDb } from '../uoa-delegated-credential-authority.js'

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

const generateAgentCredentialToken = (): string =>
  `${AGENT_CREDENTIAL_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`

export type MintedAgentCredential = {
  credential: AgentAccessCredential
  /** The only moment this value exists outside the agent that receives it. */
  token: string
}

export const mintAgentAccessCredential = async (
  prisma: DelegatedCredentialAuthorityDb & Pick<PrismaClient, 'agentAccessCredential'>,
  input: {
    label: string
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
  const credential = await prisma.agentAccessCredential.create({
    data: {
      expiresAt: new Date(Math.min(Date.now() + (input.ttlMs ?? AGENT_CREDENTIAL_TTL_MS),
        authority.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY)),
      label: input.label,
      organizationId: input.organizationId,
      projectId: input.projectId,
      scopes: input.scopes,
      teamId: input.teamId,
      tokenHash: hashAgentCredential(token),
      // Enough to tell two credentials apart in a list without holding either
      // secret; never enough to reconstruct one.
      tokenPrefix: token.slice(0, AGENT_CREDENTIAL_PREFIX.length + 6),
      tokenVersion: authority.tokenVersion,
      ...(authority.identity ? { uoaIdentity: authority.identity } : {}),
      userId: input.userId,
    },
  })

  return { credential, token }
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
      ok: true
      scopes: AgentAccessScope[]
    }
  | { code: AgentCredentialRejection; message: string; ok: false }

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
): Promise<AgentCredentialVerification> => {
  const presented = hashAgentCredential(token)
  const credential = await prisma.agentAccessCredential.findUnique({
    where: { tokenHash: presented },
  })
  if (!credential) {
    return {
      code: 'AGENT_CREDENTIAL_INVALID',
      message: 'Invalid agent credential',
      ok: false,
    }
  }
  // The lookup was by digest so this is equal by construction; it is here so
  // the comparison stays constant-time if that lookup ever becomes a scan.
  if (
    !timingSafeEqual(Buffer.from(credential.tokenHash, 'hex'), Buffer.from(presented, 'hex'))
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

  const authority = await readDelegatedCredentialAuthority(prisma, {
    userId: credential.userId, organizationId: credential.organizationId, teamId: credential.teamId,
    identity: credential.uoaIdentity, tokenVersion: credential.tokenVersion,
  }, authorize)
  if (authority.status !== 'allowed') {
    return { code: authority.status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'AGENT_CREDENTIAL_REVOKED',
      message: authority.status === 'unavailable'
        ? 'UnlikeOtherAI could not verify your access. Please retry.' : 'Agent credential revoked', ok: false }
  }
  const { identity: uoaIdentity, role, teamRoles } = authority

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
        roles: [role],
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
    ok: true,
    scopes: credential.scopes,
  }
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
