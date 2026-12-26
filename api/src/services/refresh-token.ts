import type { UoaRefreshRequest } from './uoa-refresh-original.js'
import type { UoaAssuranceInput } from './uoa-assurance.js'
import { randomUUID } from 'node:crypto'

import { type Prisma, type PrismaClient } from '@prisma/client'
import type { SessionClientType, UoaSessionIdentity } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  deriveRefreshTokenSuccessor,
  hashRefreshToken,
} from './refresh-token-crypto.js'
import {
  lockRefreshFamily,
  refreshTokenSelect,
  resolveReplayDescendant,
  revokeRefreshFamilyRows,
  type RefreshTokenRecord,
} from './refresh-token-family.js'
import {
  identityFromCredential,
  loadBoundUoaCredential,
  lockUoaRotationOriginal,
  prepareUoaRefresh,
  UoaRefreshBindingError,
  validateUoaRefresh,
  type RotatedUoaCredential,
} from './refresh-token-uoa.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS } from './user-session-lock.js'
import {
  ensureUoaTeamSwitchIntent,
  identityMatchesTarget,
  loadUoaTeamSwitchIntent,
  targetFromIntent,
  UoaTeamSwitchError,
  type UoaTeamSwitchIntentRecord,
} from './uoa-team-switch-intent.js'
import type { UoaTeamSwitchTarget } from './uoa-session.js'
import type { ExternalAuthTeam } from './identity-display.js'
import type { UoaTeamDirectory } from './uoa-team-directory.js'
import type { ConsumeRefreshTokenResult } from './refresh-token-result.js'
import {
  assertTeamSwitchSource,
  clearRefusedTeamSwitchIntent,
  commitUoaRotation,
  notifyUoaSessionBindingAfterCommit,
  revalidateTeamSwitchIntent,
  type UoaRotationCallbacks,
} from './refresh-token-uoa-rotation.js'

export { hashRefreshToken } from './refresh-token-crypto.js'
export { issueRefreshToken, RefreshTokenIssuanceError } from './refresh-token-issuance.js'
export { REFRESH_TOKEN_REPLAY_GRACE_MS } from './refresh-token-family.js'
export { revokeRefreshFamily as revokeFamily } from './refresh-token-family.js'
export { UoaRefreshBindingError } from './refresh-token-uoa.js'
export { UoaTeamSwitchError } from './uoa-team-switch-intent.js'
export { revokeRefreshTokenByRaw } from './refresh-token-revocation.js'
export type { ConsumeRefreshTokenResult } from './refresh-token-result.js'

type ConsumeInput = UoaRotationCallbacks & {
  authSecret: string
  /** Server callers supply the independent ring; test fixtures may use authSecret. */
  encryption?: EncryptionKeyRingInput
  rawToken: string
  ttlSeconds: number
  localeToWrite?: string
  syncUoaLocale?: (input: { accessToken: string; localeToWrite?: string }) => Promise<{ locale?: string }>
  refreshUoaSession?: (input: UoaRefreshRequest) => Promise<{
    accessToken: string
    assurance?: UoaAssuranceInput
    identity: UoaSessionIdentity
    refreshToken: string
    refreshTokenExpiresAt: Date
    team?: ExternalAuthTeam
    teamDirectory?: UoaTeamDirectory
  }>
  beforeUoaTeamSwitch?: (input: {
    sourceIdentity: UoaSessionIdentity
    target: UoaTeamSwitchTarget
    userId: string
  }) => Promise<void>
  uoaTeamSwitch?: {
    sourceIdentity: UoaSessionIdentity
    sourceProviderId: string
    sourceSessionId: string
    sourceUserId: string
    target: UoaTeamSwitchTarget
  }
  userAgent?: string | null
  clientType?: SessionClientType | null
  /** Require the token's frameSession flag to match the presenting route. */
  expectFrameSession?: boolean
  now?: Date
  clock?: () => Date
}

const FRAME_SESSION_MAX_TTL_SECONDS = 30 * 60

type RefreshPreflight =
  | { kind: 'result'; result: ConsumeRefreshTokenResult }
  | {
      kind: 'rotate'
      presented: RefreshTokenRecord
      uoa: (Awaited<ReturnType<typeof prepareUoaRefresh>> & {
        intent: UoaTeamSwitchIntentRecord | null
        intentWasPending: boolean
      }) | null
    }

type RefreshCredentialStore = Pick<
  Prisma.TransactionClient,
  'uoaSessionCredential' | 'uoaTeamSwitchIntent'
>

const successResult = async (
  prisma: RefreshCredentialStore,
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

// Consume an active refresh token and create its deterministic successor. UOA
// renewal runs between two short family-locked transactions: its refresh-token
// endpoint deterministically replays one exact successor, so concurrent or
// response-loss retries may safely perform the same network call while the
// local compare-and-swap converges on one successor. No external I/O holds a DB
// connection or advisory lock. A predecessor presented after the local grace
// window remains theft-signalling reuse and revokes the family.
export const consumeRefreshToken = async (
  prisma: PrismaClient,
  input: ConsumeInput,
): Promise<ConsumeRefreshTokenResult> => {
  const tokenHash = hashRefreshToken(input.rawToken)
  const familyHint = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    select: { familyId: true },
  })
  if (!familyHint) {
    return { ok: false, reason: 'invalid' }
  }

  const readClock = (): Date => input.clock?.() ?? input.now ?? new Date()
  const preflight: RefreshPreflight = await prisma.$transaction(async (tx) => {
    await lockRefreshFamily(tx, familyHint.familyId)
    const presented = await tx.refreshToken.findUnique({
      where: { tokenHash },
      select: refreshTokenSelect,
    }) as RefreshTokenRecord | null
    if (!presented || presented.familyId !== familyHint.familyId) {
      return {
        kind: 'result',
        result: { ok: false, reason: 'invalid' },
      }
    }

    const requestTime = readClock()
    if (
      input.expectFrameSession !== undefined
      && Boolean(presented.frameSession) !== input.expectFrameSession
    ) {
      const revokedSessionId = await revokeRefreshFamilyRows(tx, presented.familyId, requestTime)
      return {
        kind: 'result',
        result: { ok: false, reason: 'invalid', ...(revokedSessionId ? { revokedSessionId } : {}) },
      }
    }
    if (presented.revokedAt || presented.replacedById) {
      if (
        input.uoaTeamSwitch
        && (
          presented.userId !== input.uoaTeamSwitch.sourceUserId
          || presented.providerId !== input.uoaTeamSwitch.sourceProviderId
          || presented.providerType !== 'uoa'
          || presented.sessionId !== input.uoaTeamSwitch.sourceSessionId
        )
      ) {
        throw new UoaTeamSwitchError(
          'TEAM_SWITCH_CONFLICT',
          'The UnlikeOtherAI access token and refresh cookie do not identify the same session.',
          false,
        )
      }
      const replay = await resolveReplayDescendant(tx, {
        authSecret: input.authSecret,
        now: requestTime,
        root: presented,
        rootRawToken: input.rawToken,
      })
      const result = replay.ok
        ? await successResult(tx, replay.record, replay.rawToken, true)
        : replay
      if (
        input.uoaTeamSwitch
        && result.ok
        && (
          !result.uoaIdentity
          || result.uoaIdentity.subject
            !== input.uoaTeamSwitch.sourceIdentity.subject
          || !identityMatchesTarget(
            result.uoaIdentity,
            input.uoaTeamSwitch.target,
          )
        )
      ) {
        throw new UoaTeamSwitchError(
          'TEAM_SWITCH_CONFLICT',
          'A different session rotation completed before this team switch.',
          false,
        )
      }
      return {
        kind: 'result',
        result,
      }
    }
    if (presented.expiresAt.getTime() <= requestTime.getTime()) {
      const revokedSessionId = await revokeRefreshFamilyRows(tx, presented.familyId, requestTime)
      return {
        kind: 'result',
        result: { ok: false, reason: 'expired', ...(revokedSessionId ? { revokedSessionId } : {}) },
      }
    }
    if (presented.providerType !== 'uoa') {
      if (input.uoaTeamSwitch) {
        throw new UoaRefreshBindingError(
          'This refresh session is not backed by UnlikeOtherAI.',
        )
      }
      if (
        presented.replayProtectedUntil
        && presented.replayProtectedUntil.getTime() > requestTime.getTime()
      ) {
        return {
          kind: 'result',
          result: await successResult(tx, presented, input.rawToken, true),
        }
      }
      return { kind: 'rotate', presented, uoa: null }
    }
    if (!input.refreshUoaSession || !input.advanceUoaSessionBinding) {
      throw new UoaRefreshBindingError(
        'UnlikeOtherAI refresh is not configured for this session.',
      )
    }
    const prepared = await prepareUoaRefresh(tx, {
      encryption: input.encryption ?? input.authSecret,
      now: requestTime,
      presented,
    })
    if (input.uoaTeamSwitch) {
      assertTeamSwitchSource(
        input.uoaTeamSwitch,
        presented,
        prepared.expectedIdentity,
      )
    }
    const pendingIntent = await loadUoaTeamSwitchIntent(tx, {
      credential: prepared.credential,
      presented,
    })
    const intent = input.uoaTeamSwitch
      ? await ensureUoaTeamSwitchIntent(tx, {
          credential: prepared.credential,
          presented,
          target: input.uoaTeamSwitch.target,
        })
      : pendingIntent
    if (
      presented.replayProtectedUntil
      && presented.replayProtectedUntil.getTime() > requestTime.getTime()
      && !intent
    ) {
      return {
        kind: 'result',
        result: await successResult(tx, presented, input.rawToken, true),
      }
    }
    if (intent && !input.beforeUoaTeamSwitch) {
      throw new UoaRefreshBindingError(
        'UnlikeOtherAI team switching is not configured for this session.',
      )
    }
    return {
      kind: 'rotate',
      presented,
      uoa: { ...prepared, intent, intentWasPending: Boolean(pendingIntent) },
    }
  }, AUTH_LOCK_TRANSACTION_OPTIONS)

  if (preflight.kind === 'result') {
    return preflight.result
  }

  let rotatedUoa: RotatedUoaCredential | null = null
  const rotatedUoaIntent = preflight.uoa?.intent ?? null
  if (preflight.uoa) {
    try {
      const teamSwitch = rotatedUoaIntent
        ? targetFromIntent(rotatedUoaIntent)
        : undefined
      if (rotatedUoaIntent && teamSwitch) {
        await revalidateTeamSwitchIntent(prisma, {
          intent: rotatedUoaIntent,
          presented: preflight.presented,
        })
        await input.beforeUoaTeamSwitch!({
          sourceIdentity: preflight.uoa.expectedIdentity,
          target: teamSwitch,
          userId: preflight.presented.userId,
        })
        await revalidateTeamSwitchIntent(prisma, {
          intent: rotatedUoaIntent,
          presented: preflight.presented,
        })
      }
      const refreshed = await input.refreshUoaSession!({
        configUrl: preflight.uoa.credential.configUrl,
        expectedIdentity: preflight.uoa.expectedIdentity,
        expectedAssurance: preflight.uoa.expectedAssurance,
        refreshToken: preflight.uoa.refreshToken,
        userId: preflight.presented.userId,
        localeToWrite: input.localeToWrite,
        ...(teamSwitch ? { teamSwitch } : {}),
      })
      rotatedUoa = validateUoaRefresh({
        encryption: input.encryption ?? input.authSecret,
        accessToken: refreshed.accessToken,
        assurance: refreshed.assurance,
        credential: preflight.uoa.credential,
        expectedIdentity: preflight.uoa.expectedIdentity,
        expectedAssurance: preflight.uoa.expectedAssurance,
        identity: refreshed.identity,
        now: readClock(),
        refreshToken: refreshed.refreshToken,
        refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt,
        team: refreshed.team,
        teamDirectory: refreshed.teamDirectory,
        ...(teamSwitch ? { targetIdentity: teamSwitch } : {}),
      })
    } catch (error) {
      if (
        rotatedUoaIntent
        && error instanceof UoaTeamSwitchError
        && error.clearIntent
      ) {
        if (preflight.uoa.intentWasPending && error.code !== 'INTERACTION_REQUIRED') {
          throw new UoaRefreshBindingError(
            'The pending UnlikeOtherAI team switch can no longer be resumed.',
          )
        }
        await clearRefusedTeamSwitchIntent(prisma, {
          intent: rotatedUoaIntent,
          presented: preflight.presented,
        })
      }
      throw error
    }
  }

  const result: ConsumeRefreshTokenResult = await prisma.$transaction(async (tx) => {
    await lockRefreshFamily(tx, familyHint.familyId)
    const presented = await tx.refreshToken.findUnique({
      where: { tokenHash },
      select: refreshTokenSelect,
    }) as RefreshTokenRecord | null
    if (!presented || presented.familyId !== familyHint.familyId) {
      return { ok: false, reason: 'invalid' }
    }

    // A slow successful UOA refresh must not consume the local response-loss
    // grace period before its deterministic successor is committed.
    const commitTime = readClock()
    if (
      input.expectFrameSession !== undefined
      && Boolean(presented.frameSession) !== input.expectFrameSession
    ) {
      const revokedSessionId = await revokeRefreshFamilyRows(tx, presented.familyId, commitTime)
      return { ok: false, reason: 'invalid', ...(revokedSessionId ? { revokedSessionId } : {}) }
    }
    if (presented.revokedAt || presented.replacedById) {
      const replay = await resolveReplayDescendant(tx, {
        authSecret: input.authSecret,
        now: commitTime,
        root: presented,
        rootRawToken: input.rawToken,
      })
      const result = replay.ok
        ? await successResult(tx, replay.record, replay.rawToken, true)
        : replay
      if (
        rotatedUoaIntent
        && result.ok
        && (
          !result.uoaIdentity
          || !identityMatchesTarget(
            result.uoaIdentity,
            targetFromIntent(rotatedUoaIntent),
          )
        )
      ) {
        throw new UoaTeamSwitchError(
          'TEAM_SWITCH_CONFLICT',
          'A different session rotation completed before this team switch.',
          false,
        )
      }
      return result
    }
    if (presented.expiresAt.getTime() <= commitTime.getTime()) {
      await revokeRefreshFamilyRows(tx, presented.familyId, commitTime)
      return { ok: false, reason: 'expired' }
    }
    await lockUoaRotationOriginal(tx, rotatedUoa)
    if (
      presented.replayProtectedUntil
      && presented.replayProtectedUntil.getTime() > commitTime.getTime()
    ) {
      if (rotatedUoa) {
        // An ancestor replay won while UOA renewal was in flight. Keep the
        // barrier's local cookie, but adopt the exact replay-safe upstream
        // successor in place so the two credential chains cannot diverge.
        await commitUoaRotation(
          tx,
          input,
          presented,
          rotatedUoa,
          presented.id,
          rotatedUoaIntent,
        )
      }
      return successResult(tx, presented, input.rawToken, true)
    }

    const successorId = randomUUID()
    const successorRawToken = deriveRefreshTokenSuccessor(
      input.rawToken,
      input.authSecret,
    )
    const effectiveTtlSeconds = presented.frameSession
      ? Math.min(input.ttlSeconds, FRAME_SESSION_MAX_TTL_SECONDS)
      : input.ttlSeconds
    const successorExpiresAt = new Date(
      Math.min(commitTime.getTime() + effectiveTtlSeconds * 1000,
        rotatedUoa?.refreshTokenExpiresAt.getTime() ?? Infinity,
        rotatedUoa?.assurance?.expiresAt.getTime() ?? Infinity),
    )
    const claimed = await tx.refreshToken.updateMany({
      where: { id: presented.id, revokedAt: null, replacedById: null },
      data: { revokedAt: commitTime, replacedById: successorId },
    })
    if (claimed.count !== 1) {
      return { ok: false, reason: 'invalid' }
    }
    await tx.refreshToken.create({
      data: {
        id: successorId,
        userId: presented.userId,
        sessionId: presented.sessionId,
        providerId: presented.providerId,
        providerType: presented.providerType,
        familyId: presented.familyId,
        tokenHash: hashRefreshToken(successorRawToken),
        expiresAt: successorExpiresAt,
        frameSession: Boolean(presented.frameSession),
        userAgent: input.userAgent ?? undefined,
        clientType: input.clientType ?? undefined,
      },
    })
    if (rotatedUoa) {
      await commitUoaRotation(
        tx,
        input,
        presented,
        rotatedUoa,
        successorId,
        rotatedUoaIntent,
      )
    }

    return successResult(
      tx,
      {
        ...presented,
        id: successorId,
        tokenHash: hashRefreshToken(successorRawToken),
        revokedAt: null,
        replacedById: null,
        replayProtectedUntil: null,
        expiresAt: successorExpiresAt,
      },
      successorRawToken,
      false,
    )
  }, AUTH_LOCK_TRANSACTION_OPTIONS)

  await notifyUoaSessionBindingAfterCommit(input, rotatedUoa, result, preflight.presented.userId)
  if (!result.ok || !rotatedUoa) return result
  let locale: string | undefined
  let localeWriteFailed = false
  try {
    locale = (await input.syncUoaLocale?.({
      accessToken: rotatedUoa.accessToken,
      localeToWrite: input.localeToWrite,
    }))?.locale
  } catch {
    localeWriteFailed = Boolean(input.localeToWrite)
  }
  return {
    ...result,
    ...(locale ? { locale } : {}),
    ...(localeWriteFailed ? { localeWriteFailed: true } : {}),
  }
}
