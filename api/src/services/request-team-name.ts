import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  readUoaOrganizationTeam, UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps,
} from '@nessie/team-admin'

/** Response-only label, read as this request in its exact selected team. */
export const readRequestTeamName = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, teamId: string, deps: UoaRosterDeps,
): Promise<string> => {
  if (actor.tenant.teamId !== teamId) throw new UoaRosterIdentityError('Choose this team to read its name.')
  const team = await prisma.team.findFirst({ where: {
    id: teamId, project: { organizationId: actor.tenant.organizationId }, systemManaged: false,
  }, select: { name: true, externalOrgId: true, externalTeamId: true,
    project: { select: { organization: { select: { externalOrgId: true } } } } } })
  if (!team) throw new UoaRosterIdentityError('The selected team is unavailable.')
  const organizationId = team.project.organization.externalOrgId
  if (organizationId) {
    if (team.externalOrgId !== organizationId || !team.externalTeamId
      || actor.actionContext.uoaIdentity?.organizationId !== organizationId
      || actor.actionContext.uoaIdentity.teamId !== team.externalTeamId) {
      throw new UoaRosterIdentityError('The selected team binding does not match the original sign-in.')
    }
    const target = { externalOrgId: organizationId, externalTeamId: team.externalTeamId }
    return (await readUoaOrganizationTeam(target,
      await withUoaRosterSubjectAssertion(target, actor.actionContext.uoaIdentity, deps))).name
  }
  if (team.externalOrgId || team.externalTeamId || actor.actionContext.uoaIdentity) {
    throw new UoaRosterIdentityError('The selected team binding is incomplete.')
  }
  if (!team.name) throw new UoaRosterUnavailableError('The unbound team has no local name.')
  return team.name
}
