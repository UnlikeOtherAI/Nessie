import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'
import { readUoaOrganizationRoleContext, uoaRoleHoldsCapability } from './uoa-role-capabilities.js'
import type { UoaRosterDeps } from './uoa-org-request.js'
import { withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'
import { readUoaOrganizationTeam } from './uoa-org-team-read.js'
import { NESSIE_UOA_ROLE_GRANTS, NESSIE_ORGANIZATION_MANAGE_CAPABILITY } from './organization-administration-authority.js'
export class SelectedTeamManagementError extends Error {
  constructor(readonly code: 'TEAM_REQUIRED' | 'NOT_FOUND', readonly status: number) { super(code) }
}

/**
 * Required, not defaulted: a session that carries a UOA assurance credential
 * cannot mint the roster subject assertion without the app's resolver, and
 * the read then fails as "unavailable" (a 503) for every such person.
 */
export type SelectedTeamManagementDeps = UoaRosterDeps & { assuranceResolver: UoaAssuranceResolver }

export const resolveSelectedTeamManagement = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, rosterDeps: SelectedTeamManagementDeps,
) => {
    const organizationId = actor.tenant.organizationId
    const teamId = actor.tenant.teamId
    if (!teamId) throw new SelectedTeamManagementError('TEAM_REQUIRED', 400)
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId },
      select: { externalOrgId: true } })
    const team = await prisma.team.findFirst({ where: { id: teamId,
      ...(organization.externalOrgId ? { externalOrgId: organization.externalOrgId, externalTeamId: { not: null } }
        : { project: { organizationId } }),
    }, select: { externalTeamId: true } })
    if (!team) throw new SelectedTeamManagementError('NOT_FOUND', 404)
    if (organization.externalOrgId) {
      const context = await readUoaOrganizationRoleContext(organization.externalOrgId,
        actor.actionContext.uoaIdentity, rosterDeps)
      const org = uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'org', context.role, NESSIE_ORGANIZATION_MANAGE_CAPABILITY)
      // A guest of the session's own team (docs/standards/project-guests.md) is
      // proven by `/org/me` alone: UnlikeOtherAI answers no organisation or team
      // read made as a guest, and a guest manages nothing in the team.
      if (context.guest && actor.actionContext.uoaIdentity?.teamId === team.externalTeamId) {
        return { teamId, canManageOrganization: org, canManageTeam: org, isTeamMember: true }
      }
      await readUoaOrganizationTeam({ externalOrgId: organization.externalOrgId,
        externalTeamId: team.externalTeamId! }, await withUoaOrgRosterSubjectAssertion(
        organization.externalOrgId, actor.actionContext.uoaIdentity, rosterDeps))
      const teamAdmin = !!team.externalTeamId && uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'team',
        context.teamRoles[team.externalTeamId], 'teams.manage')
      return { teamId, canManageOrganization: org, canManageTeam: org || teamAdmin,
        isTeamMember: !!team.externalTeamId && !!context.teamRoles[team.externalTeamId] }
    }
    const [orgRole, teamRole] = await Promise.all([
      prisma.organizationMember.findFirst({ where: { organizationId, userId: actor.actor.actorId,
        deactivatedAt: null }, select: { role: true } }),
      prisma.teamMember.findFirst({ where: { teamId, userId: actor.actor.actorId }, select: { role: true } }),
    ])
    const org = isAdminRole(orgRole?.role)
    return { teamId, canManageOrganization: org, canManageTeam: org || isAdminRole(teamRole?.role),
      isTeamMember: teamRole !== null }
  }
