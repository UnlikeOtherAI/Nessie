import type { Prisma, PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'

import { endAgentCredentialGrants, type AgentGrantDeps } from './agent-connection-grant.js'
import { hashAgentCredential, type MintedAgentCredential } from './agent-credential.js'
import { matchesMcpAudience } from './resource.js'

/**
 * Chain-wide refresh-token replay detection (RFC 9700 §4.14.2).
 *
 * Every refresh token a credential rotates away from is remembered. Presented again within the
 * leeway it returns the same successor, because a client whose response was lost holds nothing
 * else; presented later, the only explanation is a copy, so the connection and its UOA grants end.
 * UOA's own refresh rule uses the same 120 seconds.
 */
export const REFRESH_REUSE_LEEWAY_MS = 120_000

type Db = PrismaClient | Prisma.TransactionClient
const SUCCESSOR_PURPOSE = AT_REST_SECRET_PURPOSE.agentRefreshSuccessor
type Successor = { token: string; refreshToken: string }

export const sealSuccessor = (deps: AgentGrantDeps | undefined, successor: Successor) => {
  if (!deps?.encryptionKeyRing) return {}
  const sealed = encryptWithKeyRing(toEncryptionKeyRing(deps.encryptionKeyRing), SUCCESSOR_PURPOSE,
    JSON.stringify(successor))
  return { successorCiphertext: sealed.ciphertext, successorIv: sealed.iv, successorAuthTag: sealed.authTag }
}

const openSuccessor = (deps: AgentGrantDeps | undefined, row: { successorCiphertext: string | null;
  successorIv: string | null; successorAuthTag: string | null }): Successor | null => {
  if (!deps?.encryptionKeyRing || !row.successorCiphertext || !row.successorIv || !row.successorAuthTag) return null
  try {
    const sealed = { ciphertext: row.successorCiphertext, iv: row.successorIv, authTag: row.successorAuthTag }
    const ring = toEncryptionKeyRing(deps.encryptionKeyRing)
    const plaintext = decryptWithKeyRing(ring, SUCCESSOR_PURPOSE, sealed).plaintext
    const parsed = JSON.parse(plaintext) as Successor
    return typeof parsed.token === 'string' && typeof parsed.refreshToken === 'string' ? parsed : null
  } catch { return null }
}

/**
 * Answer a refresh token no live credential holds. Unknown: invalid. Retired within the leeway:
 * the same successor. Retired before it: a replay, so the connection ends.
 */
export const answerRetiredRefreshToken = async (
  prisma: Db,
  deps: AgentGrantDeps | undefined,
  presentedHash: string,
  clientId: string | null,
  resourceTeamId?: string | null, resourceOrigin?: string, asked?: readonly string[],
): Promise<{ kind: 'issued'; credential: MintedAgentCredential } | { kind: 'invalid_grant' | 'invalid_scope' }> => {
  const retiredRow = await prisma.ephemeralAuthToken.findUnique({
    where: {
      kind_lookupKey: {
        kind: EPHEMERAL_TOKEN_KIND.AGENT_REFRESH_TOKEN_RETIREMENT,
        lookupKey: presentedHash,
      },
    },
  })
  if (!retiredRow?.subjectId) return { kind: 'invalid_grant' }
  const credential = await prisma.agentAccessCredential.findUnique({ where: { id: retiredRow.subjectId } })
  if (!credential || credential.oauthClientId !== clientId) return { kind: 'invalid_grant' }
  const retiredPayload = (retiredRow.payload && typeof retiredRow.payload === 'object' && !Array.isArray(retiredRow.payload))
    ? retiredRow.payload as Record<string, unknown> : {}
  const retired = {
    retiredAt: retiredRow.consumedAt ?? retiredRow.createdAt,
    successorCiphertext: typeof retiredPayload.successorCiphertext === 'string' ? retiredPayload.successorCiphertext : null,
    successorIv: typeof retiredPayload.successorIv === 'string' ? retiredPayload.successorIv : null,
    successorAuthTag: typeof retiredPayload.successorAuthTag === 'string' ? retiredPayload.successorAuthTag : null,
  }
  if (resourceOrigin && !matchesMcpAudience(credential.resourceOrigin, resourceOrigin)) {
    return { kind: 'invalid_grant' }
  }
  if (resourceTeamId !== undefined && (credential.resourceTeamId ?? null) !== resourceTeamId) return { kind: 'invalid_grant' }
  if (credential.revokedAt) return { kind: 'invalid_grant' }
  const successor = Date.now() - retired.retiredAt.getTime() <= REFRESH_REUSE_LEEWAY_MS
    ? openSuccessor(deps, retired) : null
  if (successor) {
    // An older successor cannot be paired with the current access token's scope metadata.
    if (credential.refreshTokenHash !== hashAgentCredential(successor.refreshToken)
      || credential.expiresAt.getTime() <= Date.now()) return { kind: 'invalid_grant' }
    const current = credential.accessScopes ?? []
    if ((asked?.length ?? 0) !== current.length || current.some(scope => !asked?.includes(scope))) {
      return { kind: 'invalid_scope' }
    }
    return { kind: 'issued', credential: { credential, ...successor } }
  }
  if (Date.now() - retired.retiredAt.getTime() <= REFRESH_REUSE_LEEWAY_MS) return { kind: 'invalid_grant' }
  const ended = await prisma.agentAccessCredential.updateMany({ data: { revokedAt: new Date() },
    where: { id: credential.id, revokedAt: null } })
  if (ended.count > 0) {
    console.warn('[mcp-agent] a retired refresh token was replayed; the connection was revoked',
      { credentialId: credential.id })
    await endAgentCredentialGrants(prisma as PrismaClient, deps, [credential.id])
  }
  return { kind: 'invalid_grant' }
}
