import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listOpenChannelMentionCandidates, resolveMessageMentions } from '@nessie/runtime'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { listSelectedTeamPeople } from './selected-team-people.js'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'

type MentionInput = {
  channelMentionUserIds?: string[]
  content: string
  teamId: string
  identity?: UoaSessionIdentity
  directory?: UoaIdentityDirectory
  channel: Parameters<typeof listOpenChannelMentionCandidates>[1] & {
    organization: { externalOrgId: string | null }
    members: readonly { user: { id: string; displayName: string | null } }[]
  }
}

export const resolveHumanMessageMentions = async (prisma: PrismaClient, input: MentionInput) => {
  const { channel, channelMentionUserIds, content, teamId } = input
  const base = resolveMessageMentions(content, { members: [] })
  if (!content.includes('@')) return base
  const memberIds = new Set(channel.members.map(member => member.user.id))
  const selected = channelMentionUserIds?.filter(id => memberIds.has(id))
  if (selected?.length === 0) return base

  if (channel.organization.externalOrgId) {
    if (!input.directory) throw new UoaRosterIdentityError('The selected team directory is unavailable.')
    const people = await listSelectedTeamPeople(prisma, {
      organizationId: channel.organizationId, teamId, identity: input.identity,
    }, input.directory)
    if (selected) {
      const live = new Set<string>(people.filter(person => !person.deactivatedAt).map(person => person.id))
      return { ...base, userIds: [...new Set(selected.filter(id => live.has(id)))] }
    }
    const open = channel.type === 'standard' && channel.visibility === 'public'
    return resolveMessageMentions(content, { members: people.flatMap(person =>
      (open || memberIds.has(person.id)) && person.displayName !== null
        ? [{ userId: person.id, displayName: person.displayName }] : []) })
  }

  if (selected) {
    // A picker selection names an identity, even if their display name has since changed.
    const rows = await prisma.organizationMember.findMany({
      where: { organizationId: channel.organizationId, deactivatedAt: null, userId: { in: selected },
        user: { uoaSub: null, teamMembers: { some: { teamId } } } },
      select: { userId: true },
    })
    return { ...base, userIds: rows.map(row => row.userId) }
  }

  const members = channel.members.map(member => ({ userId: member.user.id, displayName: member.user.displayName }))
  const open = await listOpenChannelMentionCandidates(prisma, { ...channel, teamId })
  return resolveMessageMentions(content, { members: [...members, ...open] })
}
