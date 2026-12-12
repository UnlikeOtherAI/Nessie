import { Prisma } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import type { RefreshTokenRecord } from './refresh-token-family.js'
import {
  identityFromCredential,
  UoaRefreshBindingError,
  type UoaCredentialRecord,
} from './refresh-token-uoa.js'
import type { UoaTeamSwitchTarget } from './uoa-session.js'

export type UoaTeamSwitchIntentRecord = {
  familyId: string
  userId: string
  providerId: string
  subject: string
  sourceOrganizationId: string
  sourceTeamId: string
  sourceTokenVersion: number
  sourceGeneration: number
  sourceLocalTokenId: string
  sourceUpstreamTokenHash: string
  targetOrganizationId: string
  targetTeamId: string
}

type IntentStore = Pick<Prisma.TransactionClient, 'uoaSessionCredential'>

const parseIntentRecord = (value: unknown): UoaTeamSwitchIntentRecord | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (
    typeof row.familyId !== 'string'
    || typeof row.userId !== 'string'
    || typeof row.providerId !== 'string'
    || typeof row.subject !== 'string'
    || typeof row.sourceOrganizationId !== 'string'
    || typeof row.sourceTeamId !== 'string'
    || typeof row.sourceTokenVersion !== 'number'
    || typeof row.sourceGeneration !== 'number'
    || typeof row.sourceLocalTokenId !== 'string'
    || typeof row.sourceUpstreamTokenHash !== 'string'
    || typeof row.targetOrganizationId !== 'string'
    || typeof row.targetTeamId !== 'string'
  ) {
    return null
  }
  return {
    familyId: row.familyId,
    userId: row.userId,
    providerId: row.providerId,
    subject: row.subject,
    sourceOrganizationId: row.sourceOrganizationId,
    sourceTeamId: row.sourceTeamId,
    sourceTokenVersion: row.sourceTokenVersion,
    sourceGeneration: row.sourceGeneration,
    sourceLocalTokenId: row.sourceLocalTokenId,
    sourceUpstreamTokenHash: row.sourceUpstreamTokenHash,
    targetOrganizationId: row.targetOrganizationId,
    targetTeamId: row.targetTeamId,
  }
}

export class UoaTeamSwitchError extends Error {
  constructor(
    public readonly code:
      | 'INTERACTION_REQUIRED'
      | 'TEAM_NOT_AVAILABLE'
      | 'TEAM_SWITCH_CONFLICT',
    message: string,
    public readonly clearIntent: boolean,
  ) {
    super(message)
    this.name = 'UoaTeamSwitchError'
  }
}

export const identityMatches = (
  left: UoaSessionIdentity,
  right: UoaSessionIdentity,
): boolean =>
  left.subject === right.subject
  && left.organizationId === right.organizationId
  && left.teamId === right.teamId
  && left.tokenVersion === right.tokenVersion
  && left.assuranceCredentialId === right.assuranceCredentialId

export const identityMatchesTarget = (
  identity: UoaSessionIdentity,
  target: UoaTeamSwitchTarget,
): boolean =>
  identity.organizationId === target.organizationId
  && identity.teamId === target.teamId

const targetMatches = (
  intent: UoaTeamSwitchIntentRecord,
  target: UoaTeamSwitchTarget,
): boolean =>
  intent.targetOrganizationId === target.organizationId
  && intent.targetTeamId === target.teamId

export const intentSourceMatches = (
  intent: UoaTeamSwitchIntentRecord,
  credential: UoaCredentialRecord,
  presented: RefreshTokenRecord,
): boolean =>
  intent.familyId === credential.familyId
  && intent.familyId === presented.familyId
  && intent.userId === credential.userId
  && intent.userId === presented.userId
  && intent.providerId === credential.providerId
  && intent.providerId === presented.providerId
  && intent.subject === credential.subject
  && intent.sourceOrganizationId === credential.organizationId
  && intent.sourceTeamId === credential.teamId
  && intent.sourceTokenVersion === credential.tokenVersion
  && intent.sourceGeneration === credential.generation
  && intent.sourceLocalTokenId === credential.lastLocalTokenId
  && intent.sourceLocalTokenId === presented.id
  && intent.sourceUpstreamTokenHash === credential.refreshTokenHash

const requireExactSource = (
  intent: UoaTeamSwitchIntentRecord,
  credential: UoaCredentialRecord,
  presented: RefreshTokenRecord,
): void => {
  if (!intentSourceMatches(intent, credential, presented)) {
    throw new UoaRefreshBindingError(
      'The pending UnlikeOtherAI team switch no longer matches its source session.',
    )
  }
}

export const loadUoaTeamSwitchIntent = async (
  transaction: IntentStore,
  input: {
    credential: UoaCredentialRecord
    presented: RefreshTokenRecord
  },
): Promise<UoaTeamSwitchIntentRecord | null> => {
  const row = await transaction.uoaSessionCredential.findUnique({
    where: { familyId: input.presented.familyId },
    select: { pendingTeamSwitch: true },
  })
  const intent = parseIntentRecord(row?.pendingTeamSwitch)
  if (intent) requireExactSource(intent, input.credential, input.presented)
  return intent
}

export const ensureUoaTeamSwitchIntent = async (
  transaction: IntentStore,
  input: {
    credential: UoaCredentialRecord
    presented: RefreshTokenRecord
    target: UoaTeamSwitchTarget
  },
): Promise<UoaTeamSwitchIntentRecord> => {
  const sourceIdentity = identityFromCredential(input.credential)
  if (identityMatchesTarget(sourceIdentity, input.target)) {
    throw new UoaTeamSwitchError(
      'TEAM_SWITCH_CONFLICT',
      'This UnlikeOtherAI session is already scoped to that team.',
      false,
    )
  }
  const row = await transaction.uoaSessionCredential.findUnique({
    where: { familyId: input.presented.familyId },
    select: { pendingTeamSwitch: true },
  })
  const existing = parseIntentRecord(row?.pendingTeamSwitch)
  if (existing) {
    requireExactSource(existing, input.credential, input.presented)
    if (!targetMatches(existing, input.target)) {
      throw new UoaTeamSwitchError(
        'TEAM_SWITCH_CONFLICT',
        'Another team switch is already in progress for this session.',
        false,
      )
    }
    return existing
  }

  const created: UoaTeamSwitchIntentRecord = {
    familyId: input.credential.familyId,
    providerId: input.credential.providerId,
    sourceGeneration: input.credential.generation,
    sourceLocalTokenId: input.credential.lastLocalTokenId,
    sourceOrganizationId: sourceIdentity.organizationId,
    sourceTeamId: sourceIdentity.teamId,
    sourceTokenVersion: sourceIdentity.tokenVersion!,
    sourceUpstreamTokenHash: input.credential.refreshTokenHash,
    subject: sourceIdentity.subject,
    targetOrganizationId: input.target.organizationId,
    targetTeamId: input.target.teamId,
    userId: input.credential.userId,
  }
  await transaction.uoaSessionCredential.update({
    where: { familyId: input.credential.familyId },
    data: { pendingTeamSwitch: created },
  })
  return created
}

export const deleteExactUoaTeamSwitchIntent = async (
  transaction: IntentStore,
  intent: UoaTeamSwitchIntentRecord,
): Promise<void> => {
  const row = await transaction.uoaSessionCredential.findUnique({
    where: { familyId: intent.familyId },
    select: { pendingTeamSwitch: true },
  })
  const stored = parseIntentRecord(row?.pendingTeamSwitch)
  if (
    !stored
    || stored.sourceGeneration !== intent.sourceGeneration
    || stored.sourceLocalTokenId !== intent.sourceLocalTokenId
    || stored.sourceUpstreamTokenHash !== intent.sourceUpstreamTokenHash
    || stored.targetOrganizationId !== intent.targetOrganizationId
    || stored.targetTeamId !== intent.targetTeamId
  ) {
    throw new UoaRefreshBindingError(
      'The pending UnlikeOtherAI team switch changed during commit.',
    )
  }
  await transaction.uoaSessionCredential.update({
    where: { familyId: intent.familyId },
    data: { pendingTeamSwitch: Prisma.DbNull },
  })
}

export const targetFromIntent = (
  intent: UoaTeamSwitchIntentRecord,
): UoaTeamSwitchTarget => ({
  organizationId: intent.targetOrganizationId,
  teamId: intent.targetTeamId,
})
