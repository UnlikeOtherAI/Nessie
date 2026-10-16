import type { PrismaClient } from '@prisma/client'
import type { AgentOwner, AgentRecord, UoaSessionIdentity } from '@nessie/schemas'
import { isUoaDeploymentConfigured } from '@nessie/runtime'

import type { LiveTeamPeoplePrisma } from './live-team-people.js'
import { listLiveTeamPeopleWithNames } from './live-team-people.js'
import { UoaRosterIdentityError, type UoaRosterDeps } from './uoa-org-roster.js'

export type AgentOwnerReadPrisma = LiveTeamPeoplePrisma & Pick<PrismaClient, 'organizationMember' | 'user'>

/**
 * Resolve owner state only within the selected team. A live UOA roster is the
 * bound source; local profile fields are available only to a genuine local
 * install, where old owner lifecycle behavior remains meaningful.
 */
export const resolveAgentOwnerProfiles = async (
  prisma: AgentOwnerReadPrisma,
  input: {
    organizationId: string
    ownerUserIds: readonly string[]
    teamId: string
    uoaIdentity?: UoaSessionIdentity
  },
  deps: UoaRosterDeps = {},
): Promise<Map<string, AgentOwner>> => {
  const ownerUserIds = [...new Set(input.ownerUserIds)]
  const owners = new Map<string, AgentOwner>()
  if (ownerUserIds.length === 0) return owners

  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: {
      externalOrgId: true,
      externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } },
    },
  })
  if (!team) return owners

  const externalOrgId = team.project.organization.externalOrgId
  const hasTeamBinding = team.externalOrgId !== null || team.externalTeamId !== null
  if (!externalOrgId && !hasTeamBinding) {
    if (isUoaDeploymentConfigured()) {
      throw new UoaRosterIdentityError('A UOA deployment cannot use local agent-owner profile rows.')
    }
    const members = await prisma.organizationMember.findMany({
      where: { organizationId: input.organizationId, userId: { in: ownerUserIds } },
      select: {
        deactivatedAt: true,
        user: { select: { avatarAttachmentId: true, displayName: true, id: true } },
      },
    })
    for (const member of members) {
      owners.set(member.user.id, {
        userId: member.user.id,
        ownerState: member.deactivatedAt === null ? 'active' : 'deactivated',
        ...(member.user.displayName ? { displayName: member.user.displayName } : {}),
        ...(member.user.avatarAttachmentId ? { avatarAttachmentId: member.user.avatarAttachmentId } : {}),
      })
    }
    return owners
  }

  const people = await listLiveTeamPeopleWithNames(prisma, {
    organizationId: input.organizationId,
    teamId: input.teamId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  }, deps)
  const current = new Map(people.map((person) => [person.userId, person]))
  for (const userId of ownerUserIds) {
    const person = current.get(userId)
    owners.set(userId, {
      userId,
      ownerState: person ? 'active' : 'unknown',
      ...(person?.displayName ? { displayName: person.displayName } : {}),
    })
  }
  return owners
}

/** Hydrate an already mapped record after its write transaction has ended. */
export const hydrateAgentOwnerRecord = async (
  prisma: AgentOwnerReadPrisma,
  record: AgentRecord,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<AgentRecord> => {
  if (!record.ownerUserId) return { ...record, owner: null }
  const owners = await resolveAgentOwnerProfiles(prisma, {
    organizationId: input.organizationId,
    ownerUserIds: [record.ownerUserId],
    teamId: input.teamId,
    ...(input.uoaIdentity ? { uoaIdentity: input.uoaIdentity } : {}),
  })
  return {
    ...record,
    owner: owners.get(record.ownerUserId) ?? { userId: record.ownerUserId, ownerState: 'unknown' },
  }
}
