import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listOpenChannelMentionCandidates,resolveMessageMentions } from '@nessie/runtime'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { listSelectedTeamPeople } from './selected-team-people.js'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'

/** Resolve human mentions from the selected team; private room membership remains an additional boundary. */
export const resolveHumanMessageMentions = async (prisma:PrismaClient,input:{
  content:string;teamId:string;identity?:UoaSessionIdentity;directory?:UoaIdentityDirectory;
  channel:Parameters<typeof listOpenChannelMentionCandidates>[1] & {
    organization:{externalOrgId:string|null};members:readonly {user:{id:string;displayName:string|null}}[];
  }
}) => {
  let candidates:Parameters<typeof resolveMessageMentions>[1]['members'] = []
  if (input.content.includes('@')) {
    if (input.channel.organization.externalOrgId) {
      if (!input.directory) throw new UoaRosterIdentityError('The selected team directory is unavailable.')
      const people = await listSelectedTeamPeople(prisma,{organizationId:input.channel.organizationId,
        teamId:input.teamId,identity:input.identity},input.directory)
      const members = new Set(input.channel.members.map(member=>member.user.id))
      const open = input.channel.type === 'standard' && input.channel.visibility === 'public'
      candidates = people.flatMap(person=>(open || members.has(person.id)) && person.displayName !== null
        ? [{userId:person.id,displayName:person.displayName}] : [])
    } else {
      const members = input.channel.members.flatMap(member=>member.user.displayName === null ? []
        : [{userId:member.user.id,displayName:member.user.displayName}])
      candidates = [...members,...await listOpenChannelMentionCandidates(prisma,{...input.channel,teamId:input.teamId})]
    }
  }
  return resolveMessageMentions(input.content,{members:candidates})
}
