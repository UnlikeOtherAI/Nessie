import type { AgentAccessScope, AgentOAuthClient, PrismaClient } from '@prisma/client'

import {
  agentAccessExpiry,
  agentCredentialTokenPrefix,
  generateAgentCredentialToken,
  generateAgentRefreshToken,
  hashAgentCredential,
  type MintedAgentCredential,
} from './agent-credential.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'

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
    scope: minted.credential.scopes.join(' '),
    token_type: 'Bearer',
  }
}

export type RefreshResult =
  | { credential: MintedAgentCredential; kind: 'issued' }
  | { kind: 'invalid_grant' | 'invalid_scope' | 'temporarily_unavailable' }

/**
 * Replace a credential's access and refresh tokens.
 *
 * `scope` may only restate or narrow what was granted (RFC 6749 §6); the grant
 * itself is not narrowed, and the response says which scopes the new token
 * carries.
 */
export const refreshAgentAccessCredential = async (
  prisma: PrismaClient,
  input: { client: AgentOAuthClient; refreshToken: string; scope: unknown },
  authorize = authorizeUoaRequest,
): Promise<RefreshResult> => {
  const presentedHash = hashAgentCredential(input.refreshToken)
  const credential = await prisma.agentAccessCredential.findUnique({
    where: { refreshTokenHash: presentedHash },
  })
  if (!credential || credential.oauthClientId !== input.client.id) return { kind: 'invalid_grant' }
  if (credential.revokedAt || credential.expiresAt.getTime() <= Date.now()) {
    return { kind: 'invalid_grant' }
  }
  if (typeof input.scope === 'string') {
    const asked = input.scope.split(/\s+/).filter(Boolean)
    if (asked.some((scope) => !credential.scopes.includes(scope as AgentAccessScope))) {
      return { kind: 'invalid_scope' }
    }
  }
  const authority = await readDelegatedCredentialAuthority(prisma, {
    userId: credential.userId, organizationId: credential.organizationId, teamId: credential.teamId,
    identity: credential.uoaIdentity, tokenVersion: credential.tokenVersion,
  }, authorize)
  if (authority.status === 'unavailable') return { kind: 'temporarily_unavailable' }
  if (authority.status !== 'allowed') return { kind: 'invalid_grant' }

  const token = generateAgentCredentialToken()
  const refreshToken = generateAgentRefreshToken()
  const accessExpiresAt = agentAccessExpiry(credential.expiresAt)
  const rotated = await prisma.agentAccessCredential.updateMany({
    data: {
      accessExpiresAt,
      refreshTokenHash: hashAgentCredential(refreshToken),
      tokenHash: hashAgentCredential(token),
      tokenPrefix: agentCredentialTokenPrefix(token),
    },
    where: { id: credential.id, refreshTokenHash: presentedHash, revokedAt: null },
  })
  if (rotated.count !== 1) return { kind: 'invalid_grant' }

  return {
    credential: {
      credential: {
        ...credential,
        accessExpiresAt,
        tokenPrefix: agentCredentialTokenPrefix(token),
      },
      refreshToken,
      token,
    },
    kind: 'issued',
  }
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
): Promise<void> => {
  const hash = hashAgentCredential(input.token)
  await prisma.agentAccessCredential.updateMany({
    data: { revokedAt: new Date() },
    where: {
      OR: [{ tokenHash: hash }, { refreshTokenHash: hash }],
      oauthClientId: input.client.id,
      revokedAt: null,
    },
  })
}
