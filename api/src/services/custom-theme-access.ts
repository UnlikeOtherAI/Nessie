import type { AuthorizedActionContext } from '@nessie/schemas'
import { isAdminRole } from '@nessie/schemas'
import { readUoaOrganizationRoleContext, uoaRoleHoldsCapability, type UoaRosterDeps } from '@nessie/team-admin'
import { NESSIE_UOA_ROLE_GRANTS, NESSIE_ORGANIZATION_MANAGE_CAPABILITY } from './uoa-organization-administration.js'
import { ThemeCatalogError } from './custom-themes.js'
import type { RouteDeps } from '../routes/types.js'

export const themePermissions = async (
  deps: RouteDeps, actor: AuthorizedActionContext, rosterDeps: UoaRosterDeps = {},
) => {
    const organizationId = actor.tenant.organizationId
    const teamId = actor.tenant.teamId
    if (!teamId) throw new ThemeCatalogError(400, 'Select a team first.')
    const [organization, team] = await Promise.all([
      deps.prisma.organization.findUniqueOrThrow({ where: { id: organizationId },
        select: { externalOrgId: true } }),
      deps.prisma.team.findFirst({ where: { id: teamId, project: { organizationId } },
        select: { externalTeamId: true } }),
    ])
    if (!team) throw new ThemeCatalogError(404, 'Team not found.')
    if (organization.externalOrgId) {
      const context = await readUoaOrganizationRoleContext(organization.externalOrgId,
        actor.actionContext.uoaIdentity, rosterDeps)
      const org = uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'org', context.role, NESSIE_ORGANIZATION_MANAGE_CAPABILITY)
      const teamAdmin = !!team.externalTeamId && uoaRoleHoldsCapability(NESSIE_UOA_ROLE_GRANTS, 'team',
        context.teamRoles[team.externalTeamId], 'teams.manage')
      return { teamId, canManageOrganization: org, canManageTeam: org || teamAdmin }
    }
    const [orgRole, teamRole] = await Promise.all([
      deps.prisma.organizationMember.findFirst({ where: { organizationId, userId: actor.actor.actorId,
        deactivatedAt: null }, select: { role: true } }),
      deps.prisma.teamMember.findFirst({ where: { teamId, userId: actor.actor.actorId }, select: { role: true } }),
    ])
    const org = isAdminRole(orgRole?.role)
    return { teamId, canManageOrganization: org, canManageTeam: org || isAdminRole(teamRole?.role) }
  }
