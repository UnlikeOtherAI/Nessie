import type { PrismaClient } from '@prisma/client'
import {
  isAdminActor,
  isAdminRole,
  type AuthorizedActionContext,
  type CreateTeamInvitationBody,
  type TeamInvitationRecord,
} from '@nessie/schemas'
import {
  applySupervisedInvitationInTransaction,
  createTeamInvitation,
  forgetSupervisedInvitations,
  listTeamInvitations,
  readSupervisedInvitations,
  readTeamInterface,
  recordSupervisedInvitation,
  revokeTeamInvitation,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from '@nessie/team-admin'

import { interfaceSignInRedirectUrl } from '../lib/family-origin.js'

/**
 * `POST /api/team/invitations` with `supervision`, and what the invitation
 * list and revoke do with the markers it leaves
 * (docs/standards/member-supervision.md → "Inviting a supervised member").
 * UOA sends and owns the invitation; Nessie keeps the marker keyed by UOA's
 * invitation id, and applies it when the person joins
 * (`applySupervisedInvitationsOnEntry`, `applySupervisedInvitationInTransaction`).
 */

export type SupervisedInvitationRefusal =
  | { status: 403; code: 'ORGANIZATION_ADMIN_REQUIRED'; message: string }
  | { status: 400; code: 'SUPERVISED_ADMIN_INVITATION'; message: string }
  | { status: 409; code: 'SUPERVISED_INVITATION_NOT_CREATED'; message: string }

export class SupervisedInvitationRefusedError extends Error {
  constructor(readonly refusal: SupervisedInvitationRefusal) {
    super(refusal.message)
    this.name = 'SupervisedInvitationRefusedError'
  }
}

type LocalTeam = UoaRosterTeam & { organizationId: string; teamId: string }

/**
 * Why this caller may not send this invitation as supervised, or null.
 * Supervision is a team admin's decision, as marking by hand is, and an owner
 * or admin is never supervised, so neither is anybody invited as one. Asked
 * before anything reaches UnlikeOtherAI.
 */
export const supervisedInvitationRefusal = (
  actorContext: AuthorizedActionContext,
  body: Pick<CreateTeamInvitationBody, 'supervision' | 'teamRole'>,
): SupervisedInvitationRefusal | null => {
  if (!body.supervision) return null
  if (!isAdminActor(actorContext)) {
    return { status: 403, code: 'ORGANIZATION_ADMIN_REQUIRED', message: "Only the team's admins invite a supervised member." }
  }
  if (isAdminRole(body.teamRole)) {
    return { status: 400, code: 'SUPERVISED_ADMIN_INVITATION', message: 'An admin cannot be invited as a supervised member.' }
  }
  return null
}

/** UOA's invitation, without the part Nessie keeps. */
const upstreamBody = ({ supervision: _supervision, ...invitation }: CreateTeamInvitationBody) => invitation

/** The pending invitation UOA holds for this address in this team: the newest one. */
const findPendingInvitation = async (
  team: UoaRosterTeam,
  email: string,
  deps: UoaRosterDeps,
): Promise<string | null> => {
  const address = email.trim().toLowerCase()
  const page = await listTeamInvitations(team, { limit: 100 }, deps)
  const matches = page.items.filter((invitation) =>
    invitation.email?.toLowerCase() === address && (invitation.status ?? 'pending') === 'pending')
  matches.sort((left, right) => (right.lastSentAt ?? '').localeCompare(left.lastSentAt ?? ''))
  return matches[0]?.inviteId ?? null
}

export const sendTeamInvitation = async (
  prisma: PrismaClient,
  team: LocalTeam,
  body: CreateTeamInvitationBody,
  actorContext: AuthorizedActionContext,
  deps: UoaRosterDeps,
): Promise<{ ok: true }> => {
  // Accepted in the app the team lives in: its own sign-in, when it has one.
  const returnUrl = interfaceSignInRedirectUrl(await readTeamInterface(prisma, team.teamId))
  if (!body.supervision) {
    await createTeamInvitation(team, upstreamBody(body), deps, returnUrl)
    return { ok: true }
  }
  const refusal = supervisedInvitationRefusal(actorContext, body)
  if (refusal) throw new SupervisedInvitationRefusedError(refusal)
  await createTeamInvitation(team, upstreamBody(body), deps, returnUrl)
  const inviteId = await findPendingInvitation(team, body.email, deps)
  if (!inviteId) {
    // UOA sent nothing: the address already belongs to somebody it lets in
    // without an invitation. Mark them by hand once they are in the team.
    throw new SupervisedInvitationRefusedError({
      status: 409,
      code: 'SUPERVISED_INVITATION_NOT_CREATED',
      message: 'This person already has an account that joins without an invitation. Add them, then mark them as supervised.',
    })
  }
  try {
    await prisma.$transaction((tx) => recordSupervisedInvitation(tx, {
      organizationId: team.organizationId,
      teamId: team.teamId,
      inviteId,
      ageBand: body.supervision?.ageBand ?? null,
      invitedByUserId: actorContext.actor.actorId,
    }))
  } catch (error) {
    // Never leave an invitation out that would make an ordinary member of
    // somebody the admin asked to supervise.
    await revokeTeamInvitation(team, inviteId, deps).catch(() => undefined)
    throw error
  }
  return { ok: true }
}

/** The team's invitations, each sent as supervised carrying its age band, for the team's admins. */
export const withInvitationSupervision = async (
  prisma: PrismaClient,
  teamId: string,
  actorContext: AuthorizedActionContext,
  items: TeamInvitationRecord[],
): Promise<TeamInvitationRecord[]> => {
  if (!isAdminActor(actorContext)) return items
  const markers = await readSupervisedInvitations(prisma, teamId)
  if (markers.size === 0) return items
  return items.map((item) => {
    const marker = markers.get(item.inviteId)
    return marker ? { ...item, supervision: { ageBand: marker.ageBand } } : item
  })
}

/** A revoked invitation's marker goes with it. */
export const forgetRevokedInvitation = async (
  prisma: PrismaClient,
  team: LocalTeam,
  inviteId: string,
  actorUserId: string,
): Promise<void> => {
  const markers = await readSupervisedInvitations(prisma, team.teamId)
  if (!markers.has(inviteId)) return
  await prisma.$transaction((tx) => forgetSupervisedInvitations(tx, {
    organizationId: team.organizationId, teamId: team.teamId, inviteIds: [inviteId], updatedByUserId: actorUserId,
  }))
}

/**
 * UOA has just confirmed that `userId` accepted `inviteId` for this UOA team:
 * apply its marker now, before the person's first session there. The sign-in
 * and team-switch check (`applySupervisedInvitationsOnEntry`) applies it all
 * the same if this does not run.
 */
export const applyAcceptedSupervisedInvitation = async (
  prisma: PrismaClient,
  input: { externalOrgId: string; externalTeamId: string; inviteId: string; userId: string; requestId: string },
): Promise<boolean> => {
  const team = await prisma.team.findFirst({
    where: { externalTeamId: input.externalTeamId, externalOrgId: input.externalOrgId },
    select: { id: true, project: { select: { organizationId: true } } },
  })
  if (!team) return false
  if ((await readSupervisedInvitations(prisma, team.id)).size === 0) return false
  return prisma.$transaction((tx) => applySupervisedInvitationInTransaction(tx, {
    organizationId: team.project.organizationId,
    teamId: team.id,
    userId: input.userId,
    inviteId: input.inviteId,
    requestId: input.requestId,
  }))
}
