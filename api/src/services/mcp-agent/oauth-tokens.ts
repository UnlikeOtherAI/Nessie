import type { AgentAccessScope, AgentOAuthClient, PrismaClient } from '@prisma/client'

import {
  agentAccessExpiry,
  agentCredentialTokenPrefix,
  connectionAuthorityOptions,
  generateAgentCredentialToken,
  generateAgentRefreshToken,
  hashAgentCredential,
  type MintedAgentCredential,
} from './agent-credential.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import { endAgentCredentialGrants, type AgentGrantDeps } from './agent-connection-grant.js'
import { activeAgentScopes } from './access-inheritance.js'
import { matchesMcpAudience } from './resource.js'
import { answerRetiredRefreshToken, sealSuccessor } from './refresh-replay.js'

/**
 * The token endpoint's two answers after the code exchange: a refresh, and a
 * revocation.
 *
 * An OAuth credential carries a one-hour access token and a refresh token that
 * works exactly once. Each refresh replaces both in one conditional write, so
 * two refreshes racing with the same token produce one new pair, and a refresh
 * token that has already been used is simply no longer anybody's. Neither ever
 * outlives the date the person agreed to (`expiresAt`), and a refresh re-reads
 * the same liveness every MCP call does — a revoked, deactivated or signed-out
 * person's client stops at its next refresh rather than minting tokens that
 * fail one by one.
 */

/** The token response, RFC 6749 §5.1. */
export const tokenResponse = (minted: MintedAgentCredential): Record<string, unknown> => {
  const accessExpiresAt = minted.credential.accessExpiresAt ?? minted.credential.expiresAt
  return {
    access_token: minted.token,
    expires_in: Math.max(0, Math.floor((accessExpiresAt.getTime() - Date.now()) / 1000)),
    ...(minted.refreshToken ? { refresh_token: minted.refreshToken } : {}),
    scope: activeAgentScopes(minted.credential).join(' '),
    token_type: 'Bearer',
  }
}

export type RefreshResult =
  | { credential: MintedAgentCredential; kind: 'issued' }
  | { kind: 'invalid_target' | 'invalid_grant' | 'invalid_scope' | 'temporarily_unavailable' }

/**
 * Replace a credential's access and refresh tokens.
 *
 * `scope` may only restate or narrow what was granted (RFC 6749 §6); the grant
 * itself is not narrowed, and the response says which scopes the new token
 * carries.
 */
export const refreshAgentAccessCredential = async (
  prisma: PrismaClient,
  /** `client` for an OAuth client; absent for a refreshing device-grant client. */
  input: { client?: AgentOAuthClient; resourceOrigin?: string; resourceTeamId?: string | null;
    refreshToken: string; scope: unknown },
  authorize = authorizeUoaRequest,
  grantDeps?: AgentGrantDeps,
): Promise<RefreshResult> => {
  const presentedHash = hashAgentCredential(input.refreshToken)
  const clientId = input.client?.id ?? null
  const credential = await prisma.agentAccessCredential.findUnique({
    where: { refreshTokenHash: presentedHash },
  })
  const asked = typeof input.scope === 'string' ? [...new Set(input.scope.split(/\s+/).filter(Boolean))] : undefined
  if (asked?.length === 0 || (input.scope != null && !asked)) return { kind: 'invalid_scope' }
  const recoverRetired = (db: Parameters<typeof answerRetiredRefreshToken>[0]) =>
    answerRetiredRefreshToken(db, grantDeps, presentedHash, clientId, input.resourceTeamId, input.resourceOrigin, asked)
  if (!credential) return recoverRetired(prisma)
  if (input.resourceOrigin && !matchesMcpAudience(credential.resourceOrigin, input.resourceOrigin)) {
    return { kind: 'invalid_target' }
  }
  if (input.resourceTeamId !== undefined && (credential.resourceTeamId ?? null) !== input.resourceTeamId) return { kind: 'invalid_target' }
  if (credential.oauthClientId !== clientId) return { kind: 'invalid_grant' }
  if (credential.revokedAt || credential.expiresAt.getTime() <= Date.now()) {
    return { kind: 'invalid_grant' }
  }
  if (asked?.some((scope) => !credential.scopes.includes(scope as AgentAccessScope))) {
    return { kind: 'invalid_scope' }
  }
  const accessScopes = asked ? credential.scopes.filter(scope => asked.includes(scope)) : []
  const authority = await readDelegatedCredentialAuthority(prisma, {
    userId: credential.userId, organizationId: credential.organizationId, teamId: credential.teamId,
    identity: credential.uoaIdentity, tokenVersion: credential.tokenVersion,
    ...connectionAuthorityOptions(prisma, credential),
    ...(grantDeps ? { grant: { deps: grantDeps, touch: credential.allTeams || !Array.isArray(credential.teams) || credential.teams.length === 0 } } : {}),
  }, authorize)
  if (authority.status === 'unavailable') return { kind: 'temporarily_unavailable' }
  if (authority.status !== 'allowed') return { kind: 'invalid_grant' }
  // A refresh is the program's own use: a grant-backed deadline slides to UOA's answer.
  const expiresAt = authority.expiresAt && authority.expiresAt.getTime() > credential.expiresAt.getTime()
    ? authority.expiresAt : credential.expiresAt

  const token = generateAgentCredentialToken()
  const refreshToken = generateAgentRefreshToken()
  const accessExpiresAt = agentAccessExpiry(expiresAt)
  // Serialised per credential: a refresh that loses the race on another replica finds the token
  // already retired and gets the same successor back inside the leeway.
  return prisma.$transaction(async (tx): Promise<RefreshResult> => {
    await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${credential.id}::uuid FOR UPDATE`
    const rotated = await tx.agentAccessCredential.updateMany({
      data: {
        accessScopes,
        accessExpiresAt,
        expiresAt,
        refreshTokenHash: hashAgentCredential(refreshToken),
        tokenHash: hashAgentCredential(token),
        tokenPrefix: agentCredentialTokenPrefix(token),
      },
      where: { id: credential.id, refreshTokenHash: presentedHash, revokedAt: null },
    })
    if (rotated.count !== 1) return recoverRetired(tx)
    const sealed = sealSuccessor(grantDeps, { token, refreshToken })
    const retiredAt = new Date()
    await tx.ephemeralAuthToken.create({
      data: {
        kind: 'agent_refresh_token_retirement',
        lookupKey: presentedHash,
        subjectId: credential.id,
        consumedAt: retiredAt,
        expiresAt: new Date('9999-12-31T00:00:00.000Z'),
        createdAt: retiredAt,
        payload: {
          successorCiphertext: sealed.successorCiphertext ?? null,
          successorIv: sealed.successorIv ?? null,
          successorAuthTag: sealed.successorAuthTag ?? null,
        },
      },
    })
    return {
      credential: {
        credential: {
          ...credential,
          accessScopes,
          accessExpiresAt,
          expiresAt,
          tokenPrefix: agentCredentialTokenPrefix(token),
        },
        refreshToken,
        token,
      },
      kind: 'issued',
    }
  })
}

/**
 * Revoke the credential an access or refresh token belongs to (RFC 7009).
 *
 * Either token ends the whole grant, as the person's own Revoke does: a client
 * signing out is done with Nessie, not with one hour of it. A token that is
 * unknown, already revoked or issued to another client changes nothing, and
 * the endpoint answers the same either way (RFC 7009 §2.2).
 */
export const revokeAgentOAuthToken = async (
  prisma: PrismaClient,
  input: { client: AgentOAuthClient; token: string },
  grantDeps?: AgentGrantDeps,
): Promise<void> => {
  const hash = hashAgentCredential(input.token)
  const where = { OR: [{ tokenHash: hash }, { refreshTokenHash: hash }], oauthClientId: input.client.id,
    revokedAt: null }
  const ids = (await prisma.agentAccessCredential.findMany({ where, select: { id: true } })).map((row) => row.id)
  await prisma.agentAccessCredential.updateMany({ data: { revokedAt: new Date() }, where })
  await endAgentCredentialGrants(prisma, grantDeps, ids)
}
