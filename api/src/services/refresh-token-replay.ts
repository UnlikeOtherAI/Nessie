import type { Prisma } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import {
  resolveReplayDescendant,
  type RefreshTokenRecord,
} from './refresh-token-family.js'
import {
  identityFromCredential,
  loadBoundUoaCredential,
} from './refresh-token-uoa.js'
import {
  identityMatchesTarget,
  UoaTeamSwitchError,
} from './uoa-team-switch-intent.js'
import type { UoaTeamSwitchTarget } from './uoa-session.js'
import type { ConsumeRefreshTokenResult } from './refresh-token-result.js'

type RefreshReplayRequest = {
  authSecret: string
  now: Date
  presented: RefreshTokenRecord
  rawToken: string
  teamSwitch?: {
    sourceIdentity: UoaSessionIdentity
    sourceProviderId: string
    sourceSessionId: string
    sourceUserId: string
    target: UoaTeamSwitchTarget
  }
}

export const refreshTokenSuccessResult = async (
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

const assertTeamSwitchSourceMatches = (
  teamSwitch: NonNullable<RefreshReplayRequest['teamSwitch']>,
  presented: RefreshTokenRecord,
): void => {
  if (
    presented.userId !== teamSwitch.sourceUserId
    || presented.providerId !== teamSwitch.sourceProviderId
    || presented.providerType !== 'uoa'
    || presented.sessionId !== teamSwitch.sourceSessionId
  ) {
    throw new UoaTeamSwitchError(
      'TEAM_SWITCH_CONFLICT',
      'The UnlikeOtherAI access token and refresh cookie do not identify the same session.',
      false,
    )
  }
}

const assertReplayMatchesTeamSwitch = (
  teamSwitch: NonNullable<RefreshReplayRequest['teamSwitch']>,
  result: ConsumeRefreshTokenResult,
): void => {
  if (
    result.ok
    && (
      !result.uoaIdentity
      || result.uoaIdentity.subject !== teamSwitch.sourceIdentity.subject
      || !identityMatchesTarget(result.uoaIdentity, teamSwitch.target)
    )
  ) {
    throw new UoaTeamSwitchError(
      'TEAM_SWITCH_CONFLICT',
      'A different session rotation completed before this team switch.',
      false,
    )
  }
}

/** Resolve a consumed predecessor while the caller holds its family lock. */
export const resolveRefreshTokenReplay = async (
  tx: Prisma.TransactionClient,
  input: RefreshReplayRequest,
): Promise<ConsumeRefreshTokenResult> => {
  if (input.teamSwitch) assertTeamSwitchSourceMatches(input.teamSwitch, input.presented)

  const replay = await resolveReplayDescendant(tx, {
    authSecret: input.authSecret,
    now: input.now,
    root: input.presented,
    rootRawToken: input.rawToken,
  })
  const result = replay.ok
    ? await refreshTokenSuccessResult(tx, replay.record, replay.rawToken, true)
    : replay

  if (input.teamSwitch) assertReplayMatchesTeamSwitch(input.teamSwitch, result)
  return result
}
