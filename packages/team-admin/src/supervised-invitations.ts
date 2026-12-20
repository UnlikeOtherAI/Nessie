import { randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import {
  SUPERVISED_INVITATION_LIMIT,
  SUPERVISED_INVITATIONS_SETTING_KEY,
  SupervisedInvitationsValueSchema,
  parseSupervisedInvitations,
  type SupervisedInvitationMarker,
  type SupervisionAgeBand,
} from '@nessie/schemas'

import { changeMemberSupervisionInTransaction } from './member-supervision-change.js'
import { UoaRosterUnavailableError, type UoaRosterDeps, type UoaRosterTeam } from './uoa-org-request.js'
import { readTeamInvitation } from './uoa-org-roster-invitations.js'

/**
 * Inviting somebody as a supervised member
 * (docs/standards/member-supervision.md → "Inviting a supervised member").
 *
 * UOA owns the invitation and the membership. Nessie keeps one marker per
 * invitation it sent as supervised, keyed by UOA's invitation id, in one
 * team-scope `ScopedSetting` row (`member.supervisionInvitations`): the age
 * band, the admin who sent it and when. No email, name or status is kept.
 *
 * The mark lands in the same step as the person's entry to the team: the
 * acceptance route applies it as soon as UOA confirms the acceptance, and every
 * UOA sign-in and team switch (`resolveUoaTeamContext`) checks the team's
 * markers before it issues a session there, asking UOA which subject accepted
 * each one. Either way the mark is written by `changeMemberSupervisionInTransaction`,
 * the People switch's own writer and audit, in the name of the admin who sent
 * the invitation, and the marker is removed in the same transaction, so it is
 * applied once.
 */

type MarkerReader = Pick<PrismaClient, 'scopedSetting'> | Prisma.TransactionClient

export type SupervisedInvitationTeam = { organizationId: string; teamId: string }

/** The team's pending markers, by UOA invitation id. */
export const readSupervisedInvitations = async (
  db: MarkerReader,
  teamId: string,
): Promise<Map<string, SupervisedInvitationMarker>> => {
  const row = await db.scopedSetting.findFirst({
    where: { scope: 'team', teamId, key: SUPERVISED_INVITATIONS_SETTING_KEY },
    select: { value: true },
  })
  return parseSupervisedInvitations(row?.value)
}

export class SupervisedInvitationLimitError extends Error {
  constructor() {
    super(`A team holds at most ${SUPERVISED_INVITATION_LIMIT} supervised invitations waiting to be accepted.`)
    this.name = 'SupervisedInvitationLimitError'
  }
}

/** Changes the team's markers under the row's lock; returns what it held before. */
const changeMarkers = async (
  tx: Prisma.TransactionClient,
  team: SupervisedInvitationTeam & { updatedByUserId: string },
  change: (current: Map<string, SupervisedInvitationMarker>) => Map<string, SupervisedInvitationMarker>,
): Promise<Map<string, SupervisedInvitationMarker>> => {
  await tx.$executeRaw`
    INSERT INTO "scoped_settings" (
      "id", "organization_id", "scope", "team_id", "user_id", "key", "value",
      "locked", "updated_by_user_id", "created_at", "updated_at"
    ) VALUES (
      gen_random_uuid(), ${team.organizationId}::uuid, 'team'::"SettingScope",
      ${team.teamId}::uuid, NULL, ${SUPERVISED_INVITATIONS_SETTING_KEY}, '{"invitations":{}}'::jsonb,
      false, ${team.updatedByUserId}::uuid, NOW(), NOW()
    )
    ON CONFLICT ("team_id", "key") WHERE "scope" = 'team'::"SettingScope" DO NOTHING
  `
  const [row] = await tx.$queryRaw<Array<{ value: unknown }>>`
    SELECT "value" FROM "scoped_settings"
    WHERE "team_id" = ${team.teamId}::uuid AND "scope" = 'team'::"SettingScope"
      AND "key" = ${SUPERVISED_INVITATIONS_SETTING_KEY}
    FOR UPDATE
  `
  const before = parseSupervisedInvitations(row?.value)
  const after = change(new Map(before))
  if (after.size > SUPERVISED_INVITATION_LIMIT && after.size > before.size) throw new SupervisedInvitationLimitError()
  const value = SupervisedInvitationsValueSchema.parse({ invitations: Object.fromEntries(after) })
  await tx.$executeRaw`
    UPDATE "scoped_settings"
    SET "value" = ${JSON.stringify(value)}::jsonb,
      "updated_by_user_id" = ${team.updatedByUserId}::uuid, "updated_at" = NOW()
    WHERE "team_id" = ${team.teamId}::uuid AND "scope" = 'team'::"SettingScope"
      AND "key" = ${SUPERVISED_INVITATIONS_SETTING_KEY}
  `
  return before
}

/** Keeps the marker for an invitation just sent as supervised. */
export const recordSupervisedInvitation = async (
  tx: Prisma.TransactionClient,
  input: SupervisedInvitationTeam & { inviteId: string; ageBand: SupervisionAgeBand | null; invitedByUserId: string },
): Promise<void> => {
  const marker = { ageBand: input.ageBand, invitedByUserId: input.invitedByUserId, createdAt: new Date().toISOString() }
  await changeMarkers(tx, { ...input, updatedByUserId: input.invitedByUserId },
    (markers) => markers.set(input.inviteId, marker))
}

/** Drops markers: a revoked invitation, or one UOA says can no longer be accepted. */
export const forgetSupervisedInvitations = async (
  tx: Prisma.TransactionClient,
  input: SupervisedInvitationTeam & { inviteIds: readonly string[]; updatedByUserId: string },
): Promise<void> => {
  if (input.inviteIds.length === 0) return
  await changeMarkers(tx, input, (markers) => {
    for (const inviteId of input.inviteIds) markers.delete(inviteId)
    return markers
  })
}

/**
 * The person `userId` accepted invitation `inviteId`: when it was sent as
 * supervised, mark them now and remove the marker, in the caller's
 * transaction. Returns whether a mark was written; a second call finds no
 * marker and writes nothing.
 */
export const applySupervisedInvitationInTransaction = async (
  tx: Prisma.TransactionClient,
  input: SupervisedInvitationTeam & { userId: string; inviteId: string; requestId: string },
): Promise<boolean> => {
  const before = await changeMarkers(tx, { ...input, updatedByUserId: input.userId }, (markers) => {
    markers.delete(input.inviteId)
    return markers
  })
  const marker = before.get(input.inviteId)
  if (!marker) return false
  await changeMemberSupervisionInTransaction(tx, {
    target: { organizationId: input.organizationId, teamId: input.teamId, userId: input.userId },
    supervised: true,
    ageBand: marker.ageBand,
    author: { userId: marker.invitedByUserId, requestId: input.requestId },
    invitationId: input.inviteId,
  })
  return true
}

/** Invitations UOA will never let anybody accept again: their markers are dropped. */
const FINISHED_WITHOUT_ACCEPTANCE = new Set(['declined', 'revoked', 'replaced', 'expired', 'denied', 'cancelled', 'canceled'])

/** Invitations still open in UOA: keep the marker until somebody accepts or finishes it. */
const STILL_OPEN_STATUSES = new Set(['pending', 'awaiting_approval', 'approved', 'sent'])

/**
 * At a person's entry to a team (sign-in or team switch): find whether they
 * accepted one of the team's supervised invitations and, if so, mark them
 * before the session is issued. While a team has no marker this is one
 * indexed read and nothing else. UOA is asked which subject accepted each remaining one; when it cannot
 * answer, this throws and the entry is refused rather than admitting a person
 * who may be the invited child as an ordinary member.
 */
export const applySupervisedInvitationsOnEntry = async (
  prisma: PrismaClient,
  input: SupervisedInvitationTeam & { userId: string; uoaSub: string; uoaTeam: UoaRosterTeam; requestId?: string },
  deps: UoaRosterDeps = {},
): Promise<{ applied: string | null }> => {
  const markers = await readSupervisedInvitations(prisma, input.teamId)
  if (markers.size === 0) return { applied: null }
  // Every marker is asked about, however long the person has been in the
  // team: a member removed and invited back as a child keeps the local rows of
  // their first membership, so "joined before it was sent" proves nothing.
  // The markers are few (pending invitations, at most SUPERVISED_INVITATION_LIMIT).
  const candidates = [...markers.keys()]
  const finished: string[] = []
  let accepted: string | null = null
  for (const inviteId of candidates) {
    const invitation = await readTeamInvitation(input.uoaTeam, inviteId, deps)
    if (!invitation) {
      finished.push(inviteId)
      continue
    }
    const status = invitation.status?.toLowerCase()
    if (status && FINISHED_WITHOUT_ACCEPTANCE.has(status)) {
      finished.push(inviteId)
      continue
    }
    if (status === 'accepted') {
      if (!invitation.acceptedUoaSub) {
        throw new UoaRosterUnavailableError('[uoa] accepted team invitation is missing the accepting subject')
      }
      if (invitation.acceptedUoaSub === input.uoaSub) accepted = inviteId
      continue
    }
    if (status && STILL_OPEN_STATUSES.has(status)) {
      continue
    }
    throw new UoaRosterUnavailableError('[uoa] team invitation returned an unrecognized status')
  }
  if (!accepted && finished.length === 0) return { applied: null }
  const applied = await prisma.$transaction(async (tx) => {
    if (finished.length > 0) {
      await forgetSupervisedInvitations(tx, { ...input, inviteIds: finished, updatedByUserId: input.userId })
    }
    return accepted
      ? applySupervisedInvitationInTransaction(tx, {
        ...input, inviteId: accepted, requestId: input.requestId ?? randomUUID(),
      })
      : false
  })
  return { applied: applied ? accepted : null }
}
