import { randomBytes, randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  encryptWithKeyRing,
  toEncryptionKeyRing,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'
import type { SessionClientType, UoaSessionIdentity } from '@nessie/schemas'
import { hashRefreshToken } from './refresh-token-crypto.js'
import {
  AUTH_LOCK_TRANSACTION_OPTIONS,
  lockUserSessions,
} from './user-session-lock.js'

type IssueInput = {
  userId: string
  organizationId: string
  sessionId: string
  providerId: string
  providerType: string
  ttlSeconds: number
  encryption?: EncryptionKeyRingInput
  uoaSession?: {
    configUrl: string
    identity: UoaSessionIdentity
    refreshToken: string
    refreshTokenExpiresAt: Date
  }
  familyId?: string
  userAgent?: string | null
  clientType?: SessionClientType | null
  expectedPasswordHash?: string
}

export class RefreshTokenIssuanceError extends Error {
  constructor() {
    super('The authenticated user state changed before session issuance.')
    this.name = 'RefreshTokenIssuanceError'
  }
}

/** Issue one hash-only local token and, for UOA, its encrypted family proof. */
export const issueRefreshToken = async (
  prisma: PrismaClient,
  input: IssueInput,
): Promise<{ expiresAt: Date; rawToken: string }> => {
  if (
    (input.providerType === 'uoa' && (!input.uoaSession || !input.encryption))
    || (input.providerType !== 'uoa' && input.uoaSession)
    || input.uoaSession?.identity.tokenVersion === null
  ) {
    throw new Error('Refresh-token UOA session does not match its provider.')
  }
  const rawToken = randomBytes(32).toString('base64url')
  const familyId = input.familyId ?? randomUUID()
  const localTokenId = randomUUID()
  const createLocalToken = (
    tx: Pick<Prisma.TransactionClient, 'refreshToken'>,
    expiresAt: Date,
  ) => tx.refreshToken.create({
    data: {
      id: localTokenId,
      userId: input.userId,
      sessionId: input.sessionId,
      providerId: input.providerId,
      providerType: input.providerType,
      familyId,
      tokenHash: hashRefreshToken(rawToken),
      expiresAt,
      userAgent: input.userAgent ?? undefined,
      clientType: input.clientType ?? undefined,
    },
  })
  const encrypted = input.uoaSession
    ? encryptWithKeyRing(
        toEncryptionKeyRing(input.encryption!),
        'uoa.refresh',
        input.uoaSession.refreshToken,
      )
    : null
  const expiresAt = await prisma.$transaction(async (tx) => {
    await lockUserSessions(tx, input.userId)
    let activeUser: { passwordHash: string | null } | null
    if (input.uoaSession) {
      const { identity } = input.uoaSession
      // Hold the current Nessie account-link epoch stable while this family is
      // created. The upstream exchange already verified identity; this lock
      // ensures a concurrent unlink, org/team switch, or epoch advance cannot
      // make that proof stale between validation and durable issuance.
      const links = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT pal."id"
        FROM "product_account_links" pal
        JOIN "organizations" org ON org."id" = pal."organization_id"
        JOIN "teams" team ON team."external_team_id" = ${identity.teamId}
          AND team."external_org_id" = ${identity.organizationId}
        JOIN "projects" project ON project."id" = team."project_id"
          AND project."organization_id" = pal."organization_id"
        JOIN "organization_principals" principal
          ON principal."organization_id" = pal."organization_id"
          AND principal."user_id" = pal."user_id"
        WHERE pal."organization_id" = ${input.organizationId}::uuid
          AND pal."user_id" = ${input.userId}::uuid
          AND pal."product_slug" = 'nessie'
          AND pal."status" = 'linked'::"ProductAccountLinkStatus"
          AND pal."uoa_sub" = ${identity.subject}
          AND pal."uoa_token_version" = ${identity.tokenVersion}
          AND org."external_org_id" = ${identity.organizationId}
          AND principal."uoa_sub" = ${identity.subject}
        FOR SHARE OF pal, team
      `)
      activeUser = links.length === 1
        ? await tx.user.findFirst({
          where: { id: input.userId, uoaSub: identity.subject },
          select: { passwordHash: true },
        })
        : null
    } else {
      activeUser = await tx.user.findFirst({
        where: {
          id: input.userId,
          organizationMembers: {
            some: {
              deactivatedAt: null,
              organizationId: input.organizationId,
              organization: { externalOrgId: null },
            },
          },
        },
        select: { passwordHash: true },
      })
    }
    if (
      !activeUser
      || (
        input.expectedPasswordHash !== undefined
        && activeUser.passwordHash !== input.expectedPasswordHash
      )
    ) {
      throw new RefreshTokenIssuanceError()
    }

    const lockedExpiresAt = new Date(Date.now() + input.ttlSeconds * 1000)
    await createLocalToken(tx, lockedExpiresAt)
    if (input.uoaSession && encrypted) {
      await tx.uoaSessionCredential.create({
        data: {
          familyId,
          userId: input.userId,
          providerId: input.providerId,
          subject: input.uoaSession.identity.subject,
          organizationId: input.uoaSession.identity.organizationId,
          teamId: input.uoaSession.identity.teamId,
          tokenVersion: input.uoaSession.identity.tokenVersion!,
          configUrl: input.uoaSession.configUrl,
          refreshTokenHash: hashRefreshToken(input.uoaSession.refreshToken),
          refreshTokenCiphertext: encrypted.ciphertext,
          refreshTokenIv: encrypted.iv,
          refreshTokenAuthTag: encrypted.authTag,
          refreshTokenExpiresAt: input.uoaSession.refreshTokenExpiresAt,
          lastLocalTokenId: localTokenId,
        },
      })
    }
    return lockedExpiresAt
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
  return { rawToken, expiresAt }
}
