import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'
import { listUoaUsersForOrganization, listUsersForOrganization, type UserChannelScope } from './users.js'

type SelectedTeamPeopleInput = { organizationId: string; teamId: string; identity?: UoaSessionIdentity }

const listSelectedTeamPeopleWith = async (
  prisma: PrismaClient,
  input: SelectedTeamPeopleInput,
  readDirectory: UoaIdentityDirectory['listCurrent'],
  scope: UserChannelScope = {},
) => {
  const org = await prisma.organization.findUnique({where:{id:input.organizationId},select:{externalOrgId:true}})
  if (!org) throw new UoaRosterIdentityError('The selected organisation is unavailable.')
  if (org.externalOrgId) {
    const team = await prisma.team.findFirst({where:{id:input.teamId,externalOrgId:org.externalOrgId,
      project:{organizationId:input.organizationId}},select:{externalTeamId:true}})
    if (!team?.externalTeamId || !input.identity || input.identity.organizationId !== org.externalOrgId
      || input.identity.teamId !== team.externalTeamId) throw new UoaRosterIdentityError('Select a current UOA team.')
    const members = await readDirectory({externalOrgId:org.externalOrgId,externalTeamId:team.externalTeamId,
      identity:input.identity})
    return listUoaUsersForOrganization(prisma,input.organizationId,members,scope)
  }
  const members = await prisma.teamMember.findMany({where:{teamId:input.teamId},select:{userId:true}})
  const ids = new Set(members.map(member=>member.userId))
  return (await listUsersForOrganization(prisma,input.organizationId,scope)).filter(person=>ids.has(person.id))
}

/** A fresh recipient snapshot for grants, mentions and assignment authorization. */
export const listSelectedTeamPeople = (
  prisma: PrismaClient, input: SelectedTeamPeopleInput, directory: UoaIdentityDirectory,
) => listSelectedTeamPeopleWith(prisma, input, current => directory.listCurrent(current))

/**
 * Display only: the admitted selected team's existing bounded 30-second person cache. A row names
 * the selected team's live rooms and no other team's, even one the reader shares with that person.
 */
export const listSelectedTeamPeopleForDisplay = (
  prisma: PrismaClient, input: SelectedTeamPeopleInput, directory: UoaIdentityDirectory,
) => listSelectedTeamPeopleWith(prisma, input, current => directory.list(current), { channelTeamId: input.teamId })
