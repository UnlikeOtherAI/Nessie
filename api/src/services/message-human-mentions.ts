import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { listOpenChannelMentionCandidates, resolveMessageMentions } from '@nessie/runtime'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { listSelectedTeamPeople } from './selected-team-people.js'
import { bindSelectedMentionUserIds } from './selected-mention-tokens.js'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'

type MentionInput = {
  channelMentionUserIds?: string[]
  content: string
  teamId: string
  /**
   * The sender is a project guest. Their team's people directory is not theirs
   * to read, so for now nobody is bound from their text (docs/plans/2026-12-17-project-guests).
   */
  guest?: boolean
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
  if (!content.includes('@') || input.guest) return base
  const memberIds = new Set<string>(channel.members.map(member => member.user.id))
  const selected = channelMentionUserIds?.filter(id => memberIds.has(id))
  if (selected?.length === 0) return base

  if (channel.organization.externalOrgId) {
    if (!input.directory) throw new UoaRosterIdentityError('The selected team directory is unavailable.')
    const people = await listSelectedTeamPeople(prisma, {
      organizationId: channel.organizationId, teamId, identity: input.identity,
    }, input.directory)
    if (selected) {
      const active = people.filter(person => !person.deactivatedAt)
      return { ...base, userIds: bindSelectedMentionUserIds(content, selected, active) }
    }
    const open = channel.type === 'standard' && channel.visibility === 'public'
    return resolveMessageMentions(content, { members: people.flatMap(person =>
      (open || memberIds.has(person.id)) && person.displayName !== null
        ? [{ userId: person.id, displayName: person.displayName }] : []) })
  }

  if (selected) {
    const people = await prisma.user.findMany({
      where: {
        uoaSub: null,
        organizationMembers: { some: { organizationId: channel.organizationId, deactivatedAt: null } },
        teamMembers: { some: { teamId, team: { project: { organizationId: channel.organizationId } } } },
      },
      select: { id: true, displayName: true },
    })
    return { ...base, userIds: bindSelectedMentionUserIds(content, selected, people) }
  }

  const members = channel.members.map(member => ({ userId: member.user.id, displayName: member.user.displayName }))
  const open = await listOpenChannelMentionCandidates(prisma, { ...channel, teamId })
  return resolveMessageMentions(content, { members: [...members, ...open] })
}
