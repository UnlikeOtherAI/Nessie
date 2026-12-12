import {
  createHash,
  createPublicKey,
  timingSafeEqual,
  verify,
} from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import type {
  AuthorizedActionContext,
  ExecutorEnrollmentRequest,
} from '@nessie/schemas'
import { ExecutorEnrollmentRequestSchema } from '@nessie/schemas'
import type { z } from 'zod'

import {
  canManageExecutor,
  requireHumanActor,
  resolveExecutorHumanAccess,
} from './executor-access.js'
import { canonicalExecutorJson, canonicalExecutorPayload } from './executor-canonical-json.js'
import { getExecutorForManagement } from './executor-records.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from './executor-private-session-owner.js'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

const digest = (value: string): string =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`

const fingerprint = (machinePublicKey: string): string =>
  `sha256:${createHash('sha256').update(machinePublicKey).digest('hex')}`

const verifierFor = (challenge: string): Buffer =>
  Buffer.from(digest(challenge), 'utf8')

const decodeBase64Url = (value: string): Buffer => Buffer.from(value, 'base64url')

const executorPublicKey = (machinePublicKey: string) => {
  const raw = decodeBase64Url(machinePublicKey)
  if (raw.length !== 32) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.ENROLLMENT_PROOF_INVALID,
      'Executor public keys must be Ed25519 raw public keys.',
    )
  }
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  })
}

export const assertValidExecutorEnrollmentProof = (input: ExecutorEnrollmentRequest): void => {
  const descriptorDigest = digest(canonicalExecutorJson(input.descriptor.descriptor))
  const publicKey = executorPublicKey(input.machinePublicKey)
  const descriptorValid = verify(
    null,
    Buffer.from(canonicalExecutorPayload('nessie.executor.descriptor.v1', input.descriptor.descriptor)),
    publicKey,
    decodeBase64Url(input.descriptor.signature),
  )
  const enrollmentValid = verify(
    null,
    Buffer.from(canonicalExecutorPayload('nessie.executor.enrollment.v1', {
      challenge: input.challenge,
      descriptorDigest,
      enrollmentId: input.enrollmentId,
      machinePublicKey: input.machinePublicKey,
    })),
    publicKey,
    decodeBase64Url(input.proof),
  )
  if (!descriptorValid || !enrollmentValid) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.ENROLLMENT_PROOF_INVALID,
      'Executor enrollment proof is invalid.',
    )
  }
}

export type PendingExecutorEnrollment = {
  executorId: string
  fingerprint: string
  descriptorDigest: string
  expiresAt: string
}

/**
 * A public enrollment endpoint may call this function: possession of the
 * 256-bit invitation challenge and a valid key proof are both mandatory, and
 * the verifier is consumed only after the human confirmation transaction.
 */
type StoredExecutorEnrollment = {
  id: string
  executorId: string
  challengeVerifier: string
  pendingPublicKey: string | null
  pendingFingerprint: string | null
  descriptorDigest: string | null
}

const parseExecutorEnrollmentPayload = (value: unknown): StoredExecutorEnrollment | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.executorId !== 'string' || typeof r.challengeVerifier !== 'string') {
    return null
  }
  return {
    id: r.id,
    executorId: r.executorId,
    challengeVerifier: r.challengeVerifier,
    pendingPublicKey: typeof r.pendingPublicKey === 'string' ? r.pendingPublicKey : null,
    pendingFingerprint: typeof r.pendingFingerprint === 'string' ? r.pendingFingerprint : null,
    descriptorDigest: typeof r.descriptorDigest === 'string' ? r.descriptorDigest : null,
  }
}

export const submitExecutorEnrollment = async (
  prisma: PrismaClient,
  input: z.input<typeof ExecutorEnrollmentRequestSchema>,
  now = new Date(),
): Promise<PendingExecutorEnrollment> => {
  const parsed = ExecutorEnrollmentRequestSchema.parse(input)
  assertValidExecutorEnrollmentProof(parsed)
  const descriptorDigest = digest(canonicalExecutorJson(parsed.descriptor.descriptor))
  const publicKeyFingerprint = fingerprint(parsed.machinePublicKey)
  const enrollmentRefRow = await prisma.ephemeralAuthToken.findUnique({
    where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT, lookupKey: parsed.enrollmentId } },
    select: { subjectId: true },
  })
  if (!enrollmentRefRow?.subjectId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_USED, 'Enrollment is unavailable.')
  }
  const refExecutorId = enrollmentRefRow.subjectId

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${refExecutorId}`}, 0))
    `)
    const tokenRow = await tx.ephemeralAuthToken.findUnique({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT, lookupKey: parsed.enrollmentId } },
    })
    const payload = parseExecutorEnrollmentPayload(tokenRow?.payload)
    const executor = payload ? await tx.executor.findUnique({ where: { id: payload.executorId } }) : null
    if (!tokenRow || !payload || !executor || payload.executorId !== executor.id) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_USED, 'Enrollment is unavailable.')
    }
    if (tokenRow.expiresAt <= now) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_EXPIRED, 'Enrollment has expired.')
    }
    const expectedVerifier = verifierFor(parsed.challenge)
    const actualVerifier = Buffer.from(payload.challengeVerifier, 'utf8')
    const challengeMatches = expectedVerifier.length === actualVerifier.length
      && timingSafeEqual(expectedVerifier, actualVerifier)
    if (!challengeMatches) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.ENROLLMENT_PROOF_INVALID,
        'Executor enrollment proof is invalid.',
      )
    }
    if (tokenRow.consumedAt) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_USED, 'Enrollment was already used.')
    }
    if (executor.status !== 'pending_pairing') {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_USED, 'Executor is no longer pairable.')
    }
    if (payload.pendingPublicKey) {
      if (
        payload.pendingPublicKey === parsed.machinePublicKey
        && payload.pendingFingerprint === publicKeyFingerprint
        && payload.descriptorDigest === descriptorDigest
      ) {
        return {
          executorId: payload.executorId,
          fingerprint: publicKeyFingerprint,
          descriptorDigest,
          expiresAt: tokenRow.expiresAt.toISOString(),
        }
      }
      throw new ExecutorError(EXECUTOR_ERROR_CODES.ENROLLMENT_USED, 'Enrollment was already used.')
    }

    await tx.ephemeralAuthToken.update({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT, lookupKey: payload.id } },
      data: {
        payload: {
          ...payload,
          descriptorDigest,
          pendingFingerprint: publicKeyFingerprint,
          pendingPublicKey: parsed.machinePublicKey,
        } as unknown as Prisma.InputJsonValue,
      },
    })
    await tx.executorCapabilityRevision.create({
      data: {
        executorId: payload.executorId,
        revision: parsed.descriptor.descriptor.revision,
        descriptor: parsed.descriptor.descriptor as Prisma.InputJsonValue,
        localPolicyDigest: parsed.descriptor.descriptor.localPolicyDigest,
        signature: parsed.descriptor.signature,
      },
    })
    return {
      executorId: payload.executorId,
      fingerprint: publicKeyFingerprint,
      descriptorDigest,
      expiresAt: tokenRow.expiresAt.toISOString(),
    }
  })
}

export const getPendingExecutorEnrollment = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  executorId: string,
): Promise<PendingExecutorEnrollment | null> => {
  const managed = await getExecutorForManagement(prisma, actorContext, executorId)
  if (!managed) return null
  const rows = await prisma.ephemeralAuthToken.findMany({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT,
      subjectId: executorId,
      consumedAt: null,
    },
    orderBy: { createdAt: 'desc' },
  })
  for (const row of rows) {
    const payload = parseExecutorEnrollmentPayload(row.payload)
    if (payload?.pendingFingerprint && payload.descriptorDigest) {
      return {
        executorId,
        fingerprint: payload.pendingFingerprint,
        descriptorDigest: payload.descriptorDigest,
        expiresAt: row.expiresAt.toISOString(),
      }
    }
  }
  return null
}

export const confirmExecutorEnrollment = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { executorId: string; fingerprint: string },
  now = new Date(),
): Promise<void> => {
  const managed = await getExecutorForManagement(prisma, actorContext, input.executorId)
  if (!managed) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor not found.')
  }
  const organization = await prisma.organization.findUnique({ where: { id: actorContext.tenant.organizationId },
    select: { externalOrgId: true } })
  const needsOriginal = managed.executor.scope.kind === 'private' && organization?.externalOrgId !== null
  const original = needsOriginal
    ? await prepareExecutorPrivateSessionOwner(prisma, actorContext, input.executorId) : null
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor:${input.executorId}`}, 0))
    `)
    const actorUserId = requireHumanActor(actorContext)
    const executor = actorUserId
      ? await tx.executor.findFirst({
          where: {
            id: input.executorId,
            organizationId: actorContext.tenant.organizationId,
          },
        })
      : null
    const access = executor && actorUserId
      ? await resolveExecutorHumanAccess(
          tx,
          actorContext.tenant.organizationId,
          actorUserId,
          executor,
    actorContext,
        )
      : null
    if (!executor || !access || !canManageExecutor(executor, access)) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor not found.')
    }
    if (needsOriginal && !await consumeExecutorPrivateSessionOwner(tx, actorContext, input.executorId, original)) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
        'Original computer ownership cannot be verified. Pair a new connection to continue.')
    }
    const candidateRows = await tx.ephemeralAuthToken.findMany({
      where: {
        kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT,
        subjectId: input.executorId,
        consumedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    })
    const matched = candidateRows
      .map((row) => ({ row, payload: parseExecutorEnrollmentPayload(row.payload) }))
      .find(({ payload }) => Boolean(payload?.pendingFingerprint && payload?.pendingPublicKey))
    if (!matched?.payload || matched.row.expiresAt <= now) {
      throw new ExecutorError(
        matched ? EXECUTOR_ERROR_CODES.ENROLLMENT_EXPIRED : EXECUTOR_ERROR_CODES.FINGERPRINT_NOT_CONFIRMED,
        'No active executor enrollment is ready to confirm.',
      )
    }
    const enrollment = matched.payload
    if (enrollment.pendingFingerprint !== input.fingerprint || !enrollment.pendingPublicKey) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.FINGERPRINT_NOT_CONFIRMED,
        'The confirmation fingerprint does not match the pending executor.',
      )
    }
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${enrollment.pendingFingerprint}`}, 0))
    `)
    const pairedElsewhere = await tx.executor.findFirst({
      where: {
        machineKeyFingerprint: enrollment.pendingFingerprint,
        NOT: { id: input.executorId },
      },
      select: { id: true },
    })
    if (pairedElsewhere) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.ENROLLMENT_PROOF_INVALID,
        'This executor key is already paired.',
      )
    }
    await tx.executor.update({
      where: { id: input.executorId },
      data: {
        machineKeyFingerprint: enrollment.pendingFingerprint,
        machinePublicKey: enrollment.pendingPublicKey,
        status: 'offline',
        statusDetail: 'Awaiting authenticated executor connection.',
      },
    })
    await tx.ephemeralAuthToken.update({
      where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.EXECUTOR_ENROLLMENT, lookupKey: enrollment.id } },
      data: { consumedAt: now },
    })
  })
}
