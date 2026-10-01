import { createHash, randomBytes } from 'node:crypto'
import type { AgentAccessCredential, AgentAccessScope, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { freshTeamAuthority, TeamAdmissionError, type TeamAdmission } from '@nessie/runtime'

import { createCredentialTeamAdmission, AgentCredentialProjectionSchema,
  type AgentCredentialProjection, type CredentialAdmissionDependencies } from '../credential-team-admission.js'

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

/** 90 days. Long enough to be useful to a long-running agent, short enough
 * that an abandoned one stops working without anybody remembering to revoke it. */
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
  prisma: PrismaClient,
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
): Promise<MintedAgentCredential> => {
  const authority = await freshTeamAuthority()
  const scope = authority.scope
  if (scope.authorityKind !== 'human_session' || scope.principalKind !== 'user'
    || scope.principalId !== input.userId || scope.organizationId !== input.organizationId
    || scope.teamId !== input.teamId) {
    throw new TeamAdmissionError('AUTHORITY_REVOKED', 'The original approving session is required.')
  }
  const tokenVersion = Number(scope.subjectVersion)
  if (!Number.isSafeInteger(tokenVersion)) throw new TeamAdmissionError('AUTHORITY_REVOKED', 'Invalid subject epoch.')

  const token = generateAgentCredentialToken()
  const credential = await prisma.agentAccessCredential.create({
    data: {
      expiresAt: new Date(Date.now() + (input.ttlMs ?? AGENT_CREDENTIAL_TTL_MS)),
      label: input.label,
      organizationId: input.organizationId,
      projectId: input.projectId,
      scopes: input.scopes,
      teamId: input.teamId,
      tokenHash: hashAgentCredential(token),
      // Enough to tell two credentials apart in a list without holding either
      // secret; never enough to reconstruct one.
      tokenPrefix: token.slice(0, AGENT_CREDENTIAL_PREFIX.length + 6),
      tokenVersion,
      userId: input.userId,
    },
  })

  return { credential, token }
}

export type AgentCredentialRejection =
  | 'AGENT_CREDENTIAL_INVALID'
  | 'AGENT_CREDENTIAL_EXPIRED'
  | 'AGENT_CREDENTIAL_REVOKED'

export type AgentCredentialVerification =
  | {
      actorContext: AuthorizedActionContext
      credential: AgentCredentialProjection
      authority: TeamAdmission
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
  _prisma: PrismaClient,
  token: string,
  deps: CredentialAdmissionDependencies = {},
): Promise<AgentCredentialVerification> => {
  try {
    const result = await createCredentialTeamAdmission('agent_credential', deps)(token)
    const credential = AgentCredentialProjectionSchema.parse(result.credential)
    return { ...result, credential, ok: true, scopes: credential.scopes }
  } catch (error) {
    if (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_UNAVAILABLE') throw error
    return { code: 'AGENT_CREDENTIAL_REVOKED', message: 'Agent credential is no longer active', ok: false }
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
