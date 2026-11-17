import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import {
  isAdminActor,
  isAdminRole,
  type AuthorizedActionContext,
  type SupervisionRefusal,
  type UoaSessionIdentity,
} from '@nessie/schemas'
import { organizationTeamsWhere } from './organization-teams.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import { UoaRosterUnavailableError, type UoaRosterDeps } from './uoa-org-request.js'
import { withUoaRosterSubjectAssertion } from './uoa-org-roster.js'

/**
 * Who stands where for a supervision change or a supervisors' read
 * (docs/standards/member-supervision.md), and for a change to a member's agent
 * rules (docs/standards/member-agent-rules.md). They ask the same two things, every
 * time, from live authority:
 *
 * - the reader is one of the selected team's admins — the existing rule,
 *   `isAdminActor` on the request's admitted roles;
 * - the member is an active, ordinary member of that team: not the reader,
 *   not an owner or admin. On an organisation bound to the sign-in provider
 *   that is the provider's own answer for this one person in this one team,
 *   relayed with the reader's subject assertion; on an unbound install it is
 *   the install's own rows.
 *
 * A member promoted to admin after being marked is therefore read by nobody:
 * the mark stays stored, and it is the live standing that refuses.
 */

type TeamMemberRoles = { teamRole: string | null; orgRole: string | null }

export type SupervisionStandingDeps = {
  rosterDeps?: UoaRosterDeps
  /** The provider's answer for one person in one team; replaced in tests. */
  readUoaTeamMember?: (
    team: { externalOrgId: string; externalTeamId: string },
    subject: string,
    identity: UoaSessionIdentity,
    rosterDeps: UoaRosterDeps,
  ) => Promise<TeamMemberRoles | null>
}

export type SupervisionStanding =
  | { kind: 'reader_not_admin' }
  | { kind: 'refused'; refusal: SupervisionRefusal }
  | { kind: 'member'; organizationId: string; teamId: string; userId: string }

const readUoaTeamMember: NonNullable<SupervisionStandingDeps['readUoaTeamMember']> = async (
  team, subject, identity, rosterDeps,
) => {
  const page = await listTeamMembers(team, { status: 'ACTIVE', subjectIds: [subject], limit: 100 },
    await withUoaRosterSubjectAssertion(team, identity, rosterDeps))
  if (page.meta.hasMore || page.items.length > 1 || page.items.some((person) => person.uoaSub !== subject)) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid exact-person response.')
  }
  const member = page.items[0]
  return member && member.status === 'ACTIVE'
    ? { teamRole: member.teamRole ?? null, orgRole: member.orgRole ?? null }
    : null
}

const isAdministrator = (roles: TeamMemberRoles): boolean =>
  (roles.teamRole !== null && isAdminRole(roles.teamRole)) || (roles.orgRole !== null && isAdminRole(roles.orgRole))

/**
 * The reader's and the member's standing in the selected team. Throws the
 * provider's roster errors (`sendMemberManagementError` maps them).
 */
export const resolveSupervisionStanding = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  userId: string,
  deps: SupervisionStandingDeps = {},
): Promise<SupervisionStanding> => {
  if (actorContext.actor.actorType !== 'user' || !isAdminActor(actorContext)) return { kind: 'reader_not_admin' }
  const organizationId = actorContext.tenant.organizationId
  const teamId = selectedTeamIdOf(actorContext.tenant)
  const team = teamId ? await prisma.team.findFirst({
    where: { id: teamId, ...organizationTeamsWhere(organizationId) },
    select: { externalOrgId: true, externalTeamId: true, id: true },
  }) : null
  if (!team) return { kind: 'refused', refusal: 'not_in_team' }
  if (userId === actorContext.actor.actorId) return { kind: 'refused', refusal: 'self' }

  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  const identity = actorContext.actionContext.uoaIdentity
  if (organization?.externalOrgId) {
    if (!identity || !team.externalTeamId || team.externalOrgId !== organization.externalOrgId
      || identity.organizationId !== team.externalOrgId || identity.teamId !== team.externalTeamId) {
      return { kind: 'refused', refusal: 'not_in_team' }
    }
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
    if (!user?.uoaSub) return { kind: 'refused', refusal: 'not_signed_in' }
    const roles = await (deps.readUoaTeamMember ?? readUoaTeamMember)(
      { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId },
      user.uoaSub, identity, deps.rosterDeps ?? {})
    if (!roles) return { kind: 'refused', refusal: 'not_in_team' }
    if (isAdministrator(roles)) return { kind: 'refused', refusal: 'administrator' }
    return { kind: 'member', organizationId, teamId: team.id, userId }
  }

  const [membership, teamMembership] = await Promise.all([
    prisma.organizationMember.findFirst({
      where: { organizationId, userId, deactivatedAt: null }, select: { role: true },
    }),
    prisma.teamMember.findFirst({ where: { teamId: team.id, userId }, select: { role: true } }),
  ])
  if (!membership || !teamMembership) return { kind: 'refused', refusal: 'not_in_team' }
  if (isAdministrator({ orgRole: membership.role, teamRole: teamMembership.role ?? null })) {
    return { kind: 'refused', refusal: 'administrator' }
  }
  return { kind: 'member', organizationId, teamId: team.id, userId }
}
