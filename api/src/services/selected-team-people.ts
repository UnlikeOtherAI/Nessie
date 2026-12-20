import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { guestRosterSubjects, UoaRosterIdentityError } from '@nessie/team-admin'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'
import { listLocalUsersForTeam, listUoaUsersForTeam } from './users.js'

/**
 * One current selected-team directory for pickers, mentions and assignment
 * surfaces, the team's guests included. A guest reads the people they work with
 * (docs/standards/project-guests.md).
 */
export const listSelectedTeamPeople = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; identity?: UoaSessionIdentity },
  directory: UoaIdentityDirectory,
) => {
  const org = await prisma.organization.findUnique({where:{id:input.organizationId},select:{externalOrgId:true}})
  if (!org) throw new UoaRosterIdentityError('The selected organisation is unavailable.')
  if (org.externalOrgId) {
    const team = await prisma.team.findFirst({where:{id:input.teamId,externalOrgId:org.externalOrgId,
      project:{organizationId:input.organizationId}},select:{externalTeamId:true}})
    if (!team?.externalTeamId || !input.identity || input.identity.organizationId !== org.externalOrgId
      || input.identity.teamId !== team.externalTeamId) throw new UoaRosterIdentityError('Select a current UOA team.')
    const members = await directory.listCurrent({externalOrgId:org.externalOrgId,externalTeamId:team.externalTeamId,
      identity:input.identity,
      onlySubjects:await guestRosterSubjects(prisma,{teamId:input.teamId,subject:input.identity.subject})})
    return listUoaUsersForTeam(prisma, input.organizationId, input.teamId, members)
  }
  return listLocalUsersForTeam(prisma, input.organizationId, input.teamId)
}
