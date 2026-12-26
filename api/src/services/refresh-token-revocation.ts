import type { PrismaClient } from '@prisma/client'

import type { BeforeRefreshFamilyRevocation } from './uoa-family-logout.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import { revokeRefreshFamily } from './refresh-token-family.js'

/**
 * Revoke the family of a presented token. Unknown tokens deliberately remain a
 * no-op so logout is idempotent, while the caller still learns whom to evict
 * from its access-token cache after a real revocation.
 */
export const revokeRefreshTokenByRaw = async (
  prisma: PrismaClient,
  rawToken: string,
  beforeRevoke?: BeforeRefreshFamilyRevocation,
  options?: { expectFrameSession?: boolean },
): Promise<{ userId: string; sessionId?: string } | null> => {
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(rawToken) },
    select: { familyId: true, frameSession: true, sessionId: true, userId: true },
  })
  if (!record) return null
  if (
    options?.expectFrameSession !== undefined
    && Boolean(record.frameSession) !== options.expectFrameSession
  ) {
    return null
  }
  await revokeRefreshFamily(prisma, record.familyId, beforeRevoke)
  return { userId: record.userId, ...(record.sessionId ? { sessionId: record.sessionId } : {}) }
}
