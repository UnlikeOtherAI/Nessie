import type { UoaAssuranceInput } from './uoa-assurance.js'
import {
  loadRefreshOriginal, fenceRefreshOriginal, sameOriginalAssurance, UoaRefreshOriginalError,
} from './uoa-refresh-original.js'
import type { Prisma } from '@prisma/client'
import {
  decryptWithKeyRing,
  encryptWithKeyRing,
  toEncryptionKeyRing,
  type EncryptedParts,
  type EncryptionKeyRingInput,
} from '@nessie/runtime'
import {
  UoaSessionIdentitySchema,
  type UoaSessionIdentity,
} from '@nessie/schemas'

import type { ExternalAuthTeam } from './identity-display.js'
import { hashRefreshToken } from './refresh-token-crypto.js'
import type { RefreshTokenRecord } from './refresh-token-family.js'
import type { UoaTeamDirectory } from './uoa-team-directory.js'

export type UoaCredentialRecord = {
  familyId: string
  userId: string
  providerId: string
  subject: string
  organizationId: string
  teamId: string
  tokenVersion: number
  assuranceCredentialId?: string | null
  configUrl: string
  refreshTokenHash: string
  refreshTokenCiphertext: string
  refreshTokenIv: string
  refreshTokenAuthTag: string
  refreshTokenExpiresAt: Date
  lastLocalTokenId: string
  generation: number
}

export type RotatedUoaCredential = {
  /** Ephemeral only: consumed by UOA settings relay and never persisted. */
  accessToken: string
  assurance?: UoaAssuranceInput
  assuranceEncryption?: EncryptionKeyRingInput
  credential: UoaCredentialRecord
  encrypted: EncryptedParts
  identity: UoaSessionIdentity
  refreshTokenExpiresAt: Date
  refreshTokenHash: string
  // The refreshed token's verified `org` claim, carried through to the local
  // role projection in `uoa-session-context.ts`.
  team?: ExternalAuthTeam
  teamDirectory?: UoaTeamDirectory
}

export class UoaRefreshBindingError extends Error {
  readonly definitive = true

  constructor(message: string) {
    super(message)
    this.name = 'UoaRefreshBindingError'
  }
}

type RefreshCredentialStore = Pick<
  Prisma.TransactionClient,
  'uoaSessionCredential'
>

const uoaCredentialSelect = {
  familyId: true,
  userId: true,
  providerId: true,
  subject: true,
  organizationId: true,
  teamId: true,
  tokenVersion: true,
  assuranceCredentialId: true,
  configUrl: true,
  refreshTokenHash: true,
  refreshTokenCiphertext: true,
  refreshTokenIv: true,
  refreshTokenAuthTag: true,
  refreshTokenExpiresAt: true,
  lastLocalTokenId: true,
  generation: true,
} as const

export const identityFromCredential = (
  credential: UoaCredentialRecord,
): UoaSessionIdentity => {
  const parsed = UoaSessionIdentitySchema.safeParse({
    organizationId: credential.organizationId,
    subject: credential.subject,
    teamId: credential.teamId,
    tokenVersion: credential.tokenVersion,
    assuranceCredentialId: credential.assuranceCredentialId ?? undefined,
  })
  if (!parsed.success) {
    throw new UoaRefreshBindingError(
      'The stored UnlikeOtherAI session proof is invalid.',
    )
  }
  return parsed.data
}

export const loadBoundUoaCredential = async (
  prisma: RefreshCredentialStore,
  record: RefreshTokenRecord,
): Promise<UoaCredentialRecord> => {
  const credential = await prisma.uoaSessionCredential.findUnique({
    where: { familyId: record.familyId },
    select: uoaCredentialSelect,
  }) as UoaCredentialRecord | null
  if (
    !credential
    || credential.userId !== record.userId
    || credential.providerId !== record.providerId
    || credential.lastLocalTokenId !== record.id
  ) {
    throw new UoaRefreshBindingError(
      'This legacy UnlikeOtherAI session must sign in again.',
    )
  }
  identityFromCredential(credential)
  return credential
}

export const prepareUoaRefresh = async (
  prisma: RefreshCredentialStore & Pick<Prisma.TransactionClient, 'uoaAssuranceCredential'>,
  input: {
    encryption: EncryptionKeyRingInput
    now: Date
    presented: RefreshTokenRecord
  },
): Promise<{
  credential: UoaCredentialRecord
  expectedIdentity: UoaSessionIdentity
  expectedAssurance?: UoaAssuranceInput
  refreshToken: string
}> => {
  const credential = await loadBoundUoaCredential(prisma, input.presented)
  if (credential.refreshTokenExpiresAt.getTime() <= input.now.getTime()) {
    throw new UoaRefreshBindingError(
      'This UnlikeOtherAI session has expired. Sign in again.',
    )
  }
  let refreshToken: string
  try {
    refreshToken = decryptWithKeyRing(
      toEncryptionKeyRing(input.encryption),
      'uoa.refresh',
      {
        authTag: credential.refreshTokenAuthTag,
        ciphertext: credential.refreshTokenCiphertext,
        iv: credential.refreshTokenIv,
      },
    ).plaintext
  } catch {
    throw new UoaRefreshBindingError(
      'The stored UnlikeOtherAI session credential is invalid.',
    )
  }
  if (hashRefreshToken(refreshToken) !== credential.refreshTokenHash) {
    throw new UoaRefreshBindingError(
      'The stored UnlikeOtherAI session credential is invalid.',
    )
  }
  const expectedIdentity = identityFromCredential(credential)
  let original
  try {
    original = await loadRefreshOriginal(prisma, { identity: expectedIdentity, familyId: credential.familyId,
      encryption: input.encryption, now: input.now })
  } catch (error) {
    if (!(error instanceof UoaRefreshOriginalError)) throw error
    throw new UoaRefreshBindingError('The original UnlikeOtherAI session proof is unavailable.')
  }
  return { credential, expectedIdentity, expectedAssurance: original?.proof, refreshToken }
}

export const validateUoaRefresh = (input: {
  encryption: EncryptionKeyRingInput
  accessToken: string
  assurance?: UoaAssuranceInput
  assuranceEncryption?: EncryptionKeyRingInput
  credential: UoaCredentialRecord
  expectedIdentity: UoaSessionIdentity
  expectedAssurance?: UoaAssuranceInput
  identity: UoaSessionIdentity
  now: Date
  refreshToken: string
  refreshTokenExpiresAt: Date
  targetIdentity?: Pick<UoaSessionIdentity, 'organizationId' | 'teamId'>
  team?: ExternalAuthTeam
  teamDirectory?: UoaTeamDirectory
}): RotatedUoaCredential => {
  const parsedIdentity = UoaSessionIdentitySchema.safeParse(input.identity)
  // Refresh rotates transport credentials, never its original authority or scope.
  const expectedTeam = input.targetIdentity ?? input.expectedIdentity
  if (
    !parsedIdentity.success
    || parsedIdentity.data.tokenVersion === null
    || parsedIdentity.data.subject !== input.expectedIdentity.subject
    || (
      expectedTeam
      && (
        parsedIdentity.data.organizationId !== expectedTeam.organizationId
        || parsedIdentity.data.teamId !== expectedTeam.teamId
      )
    )
    || input.expectedIdentity.tokenVersion === null
    || parsedIdentity.data.tokenVersion !== input.expectedIdentity.tokenVersion
    || parsedIdentity.data.assuranceCredentialId !== input.expectedIdentity.assuranceCredentialId
    || (input.expectedAssurance?.id !== input.expectedIdentity.assuranceCredentialId)
    || !sameOriginalAssurance(input.expectedAssurance, input.assurance)
    || (input.assurance?.id !== input.expectedAssurance?.id)
    || (input.expectedIdentity.assuranceCredentialId !== undefined
      && (parsedIdentity.data.organizationId !== input.expectedIdentity.organizationId
        || parsedIdentity.data.teamId !== input.expectedIdentity.teamId))
    || input.refreshTokenExpiresAt.getTime() <= input.now.getTime()
  ) {
    throw new UoaRefreshBindingError(
      'UnlikeOtherAI returned a different session identity.',
    )
  }
  const nextRefreshTokenHash = hashRefreshToken(input.refreshToken)
  if (nextRefreshTokenHash === input.credential.refreshTokenHash) {
    throw new UoaRefreshBindingError(
      'UnlikeOtherAI did not rotate the session credential.',
    )
  }
  return {
    credential: input.credential,
    accessToken: input.accessToken,
    assurance: input.assurance,
    assuranceEncryption: input.encryption,
    encrypted: encryptWithKeyRing(
      toEncryptionKeyRing(input.encryption),
      'uoa.refresh',
      input.refreshToken,
    ),
    identity: parsedIdentity.data,
    refreshTokenExpiresAt: new Date(Math.min(input.refreshTokenExpiresAt.getTime(),
      input.expectedAssurance?.expiresAt.getTime() ?? Infinity)),
    refreshTokenHash: nextRefreshTokenHash,
    ...(input.team ? { team: input.team } : {}),
    ...(input.teamDirectory
      ? { teamDirectory: input.teamDirectory }
      : {}),
  }
}

export const uoaRotationAlreadyPersisted = (
  current: UoaCredentialRecord,
  rotated: RotatedUoaCredential,
  lastLocalTokenId: string,
): boolean =>
  current.lastLocalTokenId === lastLocalTokenId
  && current.refreshTokenHash === rotated.refreshTokenHash
  && current.subject === rotated.identity.subject
  && current.organizationId === rotated.identity.organizationId
  && current.teamId === rotated.identity.teamId
  && current.tokenVersion === rotated.identity.tokenVersion
  && (current.assuranceCredentialId ?? undefined) === rotated.identity.assuranceCredentialId

/** Revocation takes custody before token rows; successor publication follows that order. */
export const lockUoaRotationOriginal = async (
  transaction: Prisma.TransactionClient, rotated: RotatedUoaCredential | null,
): Promise<void> => {
  const id = rotated?.credential.assuranceCredentialId
  if (id) await transaction.$queryRaw`SELECT id FROM uoa_assurance_credentials WHERE id=${id}::uuid FOR UPDATE`
}

/** Recheck the captured original for both successor publication and in-flight convergence. */
export const assertUoaRotationOriginal = async (
  transaction: Prisma.TransactionClient, rotated: RotatedUoaCredential, now = new Date(),
): Promise<void> => {
  try {
    await fenceRefreshOriginal(transaction, { identity: rotated.identity, expected: rotated.assurance,
      encryption: rotated.assuranceEncryption!, familyId: rotated.credential.familyId, now })
  } catch (error) {
    if (!(error instanceof UoaRefreshOriginalError)) throw error
    throw new UoaRefreshBindingError('The original UnlikeOtherAI session proof changed during refresh.')
  }
}

export const persistUoaRotation = async (
  transaction: Prisma.TransactionClient,
  input: {
    lastLocalTokenId: string
    rotated: RotatedUoaCredential
  },
): Promise<void> => {
  const { rotated } = input
  await assertUoaRotationOriginal(transaction, rotated)
  const updated = await transaction.uoaSessionCredential.updateMany({
    where: {
      familyId: rotated.credential.familyId,
      generation: rotated.credential.generation,
      lastLocalTokenId: rotated.credential.lastLocalTokenId,
      refreshTokenHash: rotated.credential.refreshTokenHash,
      subject: rotated.credential.subject, organizationId: rotated.credential.organizationId,
      teamId: rotated.credential.teamId, tokenVersion: rotated.credential.tokenVersion,
      configUrl: rotated.credential.configUrl,
      assuranceCredentialId: rotated.credential.assuranceCredentialId ?? null,
      refreshTokenExpiresAt: rotated.credential.refreshTokenExpiresAt,
    },
    data: {
      subject: rotated.identity.subject,
      organizationId: rotated.identity.organizationId,
      teamId: rotated.identity.teamId,
      tokenVersion: rotated.identity.tokenVersion!,
      assuranceCredentialId: rotated.identity.assuranceCredentialId,
      refreshTokenHash: rotated.refreshTokenHash,
      refreshTokenCiphertext: rotated.encrypted.ciphertext,
      refreshTokenIv: rotated.encrypted.iv,
      refreshTokenAuthTag: rotated.encrypted.authTag,
      refreshTokenExpiresAt: rotated.refreshTokenExpiresAt,
      lastLocalTokenId: input.lastLocalTokenId,
      generation: { increment: 1 },
    },
  })
  if (updated.count !== 1) {
    throw new UoaRefreshBindingError(
      'UnlikeOtherAI session rotation conflicted with another request.',
    )
  }
}
