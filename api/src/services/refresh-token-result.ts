import type { UoaSessionIdentity } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { RefreshTokenRecord } from './refresh-token-family.js'
import { identityFromCredential, loadBoundUoaCredential } from './refresh-token-uoa.js'

export type ConsumeRefreshTokenResult =
  | {
      ok: true
      expiresAt: Date
      familyId: string
      rawToken: string
      replayed: boolean
      sessionId: string
      userId: string
      providerId: string
      providerType: string
      uoaIdentity?: UoaSessionIdentity
      locale?: string
      localeWriteFailed?: boolean
    }
  | { ok: false; reason: 'expired' | 'invalid' | 'reuse' }

/** Return only the identity bound to the live local token and its current upstream custody. */
export const refreshSuccessResult = async (
  prisma: Pick<Prisma.TransactionClient, 'uoaSessionCredential'>,
  record: RefreshTokenRecord,
  rawToken: string,
  replayed: boolean,
): Promise<ConsumeRefreshTokenResult> => {
  const uoaIdentity = record.providerType === 'uoa'
    ? identityFromCredential(await loadBoundUoaCredential(prisma, record))
    : undefined
  return {
    ok: true,
    expiresAt: record.expiresAt,
    familyId: record.familyId,
    rawToken,
    replayed,
    sessionId: record.sessionId,
    userId: record.userId,
    providerId: record.providerId,
    providerType: record.providerType,
    ...(uoaIdentity ? { uoaIdentity } : {}),
  }
}
