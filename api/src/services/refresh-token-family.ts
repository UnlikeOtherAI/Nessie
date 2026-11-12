import { Prisma, type PrismaClient } from '@prisma/client'

import {
  deriveRefreshTokenSuccessor,
  hashRefreshToken,
} from './refresh-token-crypto.js'
import type { BeforeRefreshFamilyRevocation } from './uoa-family-logout.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'

const MAX_REFRESH_REPLAY_CHAIN_DEPTH = 32

export const REFRESH_TOKEN_REPLAY_GRACE_MS = 60_000

export type RefreshTokenRecord = {
  id: string
  userId: string
  familyId: string
  sessionId: string
  providerId: string
  providerType: string
  tokenHash: string
  revokedAt: Date | null
  replacedById: string | null
  replayProtectedUntil: Date | null
  expiresAt: Date
}

export const refreshTokenSelect = {
  id: true,
  userId: true,
  familyId: true,
  sessionId: true,
  providerId: true,
  providerType: true,
  tokenHash: true,
  revokedAt: true,
  replacedById: true,
  replayProtectedUntil: true,
  expiresAt: true,
} as const

type RefreshFamilyStore = Pick<
  Prisma.TransactionClient,
  '$queryRaw' | 'refreshToken' | 'uoaSessionCredential'
>

export type ReplayResolution =
  | { ok: true; rawToken: string; record: RefreshTokenRecord }
  | { ok: false; reason: 'expired' | 'reuse' }

const sameRotationFamily = (
  left: RefreshTokenRecord,
  right: RefreshTokenRecord,
): boolean =>
  left.familyId === right.familyId
  && left.userId === right.userId
  && left.sessionId === right.sessionId
  && left.providerId === right.providerId
  && left.providerType === right.providerType

/** Serialize every decision for one refresh family across all API replicas. */
export const lockRefreshFamily = async (
  tx: RefreshFamilyStore,
  familyId: string,
): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`
    SELECT 1
    FROM (
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`nessie:refresh-family:${familyId}`}, 0)
      )
    ) AS acquired
  `)
}

/** Caller must already hold the family's transaction-scoped advisory lock. */
export const revokeRefreshFamilyRows = async (
  tx: RefreshFamilyStore,
  familyId: string,
  now: Date,
): Promise<void> => {
  await tx.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  })
  await tx.uoaSessionCredential.deleteMany({ where: { familyId } })
}

/** Revoke every still-live token and upstream credential in one family. */
export const revokeRefreshFamily = async (
  prisma: PrismaClient,
  familyId: string,
  beforeRevoke?: BeforeRefreshFamilyRevocation,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await lockRefreshFamily(tx, familyId)
    await beforeRevoke?.(tx, familyId)
    await revokeRefreshFamilyRows(tx, familyId, new Date())
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
}

const rejectReuse = async (
  tx: RefreshFamilyStore,
  familyId: string,
  now: Date,
): Promise<ReplayResolution> => {
  await revokeRefreshFamilyRows(tx, familyId, now)
  return { ok: false, reason: 'reuse' }
}

/**
 * Read and cryptographically verify a deterministic replacement chain using
 * the ordinary refresh reuse guard. This read grants no session and mutates
 * nothing; consumption must recheck under the family lock before publishing.
 */
export const readReplayDescendant = async (
  tx: Pick<Prisma.TransactionClient, 'refreshToken'>,
  input: {
    authSecret: string
    now: Date
    root: RefreshTokenRecord
    rootRawToken: string
    /** Server-local snapshot from this request's live-token preflight, never client input. */
    admission?: { presented: RefreshTokenRecord; at: Date }
  },
): Promise<ReplayResolution> => {
  const { authSecret, now, root, rootRawToken, admission } = input
  const admittedLive = admission && !admission.presented.revokedAt && !admission.presented.replacedById
    && admission.presented.id === root.id && admission.presented.tokenHash === root.tokenHash
    && sameRotationFamily(admission.presented, root)
    && admission.presented.expiresAt.getTime() === root.expiresAt.getTime()
    && admission.presented.expiresAt.getTime() > admission.at.getTime()
    && root.revokedAt && admission.at.getTime() <= root.revokedAt.getTime()
  if (admission && !admittedLive) return { ok: false, reason: 'reuse' }
  if (admittedLive && root.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' }
  if (
    !root.revokedAt
    || (!admittedLive && now.getTime() - root.revokedAt.getTime() > REFRESH_TOKEN_REPLAY_GRACE_MS)
  ) {
    return { ok: false, reason: 'reuse' }
  }

  let current = root
  let currentRawToken = rootRawToken
  const seen = new Set([root.id])
  let depth = 0

  while (current.revokedAt) {
    if (
      depth >= MAX_REFRESH_REPLAY_CHAIN_DEPTH
      || !current.replacedById
      || seen.has(current.replacedById)
    ) {
      return { ok: false, reason: 'reuse' }
    }
    depth += 1

    const successorRawToken = deriveRefreshTokenSuccessor(currentRawToken, authSecret)
    const successor = await tx.refreshToken.findUnique({
      where: { id: current.replacedById },
      select: refreshTokenSelect,
    }) as RefreshTokenRecord | null
    if (
      !successor
      || successor.tokenHash !== hashRefreshToken(successorRawToken)
      || !sameRotationFamily(root, successor)
    ) {
      return { ok: false, reason: 'reuse' }
    }

    seen.add(successor.id)
    current = successor
    currentRawToken = successorRawToken
  }

  if (current.replacedById) {
    return { ok: false, reason: 'reuse' }
  }
  if (current.expiresAt.getTime() <= now.getTime()) {
    return { ok: false, reason: 'expired' }
  }

  return { ok: true, rawToken: currentRawToken, record: current }
}

/** Caller holds the family lock; ordinary refresh retains its revoke/protect effects. */
export const resolveReplayDescendant = async (
  tx: RefreshFamilyStore,
  input: Parameters<typeof readReplayDescendant>[1],
): Promise<ReplayResolution> => {
  const result = await readReplayDescendant(tx, input)
  if (!result.ok) {
    await revokeRefreshFamilyRows(tx, input.root.familyId, input.now)
    return result
  }
  const { record: current, rawToken } = result
  const { now, root } = input

  const replayProtectedUntil = new Date(
    now.getTime() + REFRESH_TOKEN_REPLAY_GRACE_MS,
  )
  const protectedToken = await tx.refreshToken.updateMany({
    where: {
      id: current.id,
      revokedAt: null,
      replacedById: null,
    },
    data: { replayProtectedUntil },
  })
  if (protectedToken.count !== 1) {
    return rejectReuse(tx, root.familyId, now)
  }

  return {
    ok: true,
    rawToken,
    record: { ...current, replayProtectedUntil },
  }
}

export type RefreshFamilyPrisma = Pick<
  PrismaClient,
  '$transaction' | 'refreshToken' | 'uoaSessionCredential'
>
