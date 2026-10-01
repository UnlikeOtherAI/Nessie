import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { freshTeamAuthority, readCurrentTeamDirectory } from '@nessie/runtime'
import { parseChannelId, parseUserId } from '@nessie/schemas'

import type { UserRecord } from '../contracts/users-presence.js'
import { resolveActiveStatus } from './user-statuses.js'

/** Profiles and roles come only from this reader's independently live original Team directory. */
export const listUsersForOrganization = async (
  prisma: PrismaClient, organizationId: string,
): Promise<UserRecord[]> => {
  const current = await freshTeamAuthority()
  if (current.scope.organizationId !== organizationId) throw new TeamScopeError()
  const directory = await readCurrentTeamDirectory()
  await freshTeamAuthority()
  const ids = directory.map((person) => person.userId)
  const [memberships, statuses] = await Promise.all([
    prisma.channelMember.findMany({ where: { userId: { in: ids }, channel: {
      organizationId, teamId: current.scope.teamId, deletedAt: null,
    } }, select: { userId: true, channelId: true } }),
    prisma.userStatus.findMany({ where: { organizationId, teamId: current.scope.teamId,
      userId: { in: ids } }, include: { schedules: true, rules: true }, orderBy: { createdAt: 'asc' } }),
  ])
  await freshTeamAuthority()
  return directory.map((person) => {
    const role = person.organizationRole ?? person.teamRole
    if (!person.email || !role) throw new UoaIdentityMappingError('The current directory profile is incomplete.')
    return { id: parseUserId(person.userId), email: person.email, displayName: person.displayName, role,
      channelIds: memberships.filter((row) => row.userId === person.userId).map((row) => parseChannelId(row.channelId)),
      activeStatus: resolveActiveStatus(statuses.filter((row) => row.userId === person.userId)),
    }
  })
}

export const toMemberDirectoryView = (users: readonly UserRecord[], viewerUserId: string): UserRecord[] => {
  const shared = new Set(users.find((user) => user.id === viewerUserId)?.channelIds ?? [])
  return users.filter((user) => !user.deactivatedAt).map((user) => ({ ...user,
    channelIds: user.channelIds.filter((id) => shared.has(id)), deactivatedAt: undefined,
  }))
}

export class UoaIdentityMappingError extends Error {
  constructor(message: string) { super(message); this.name = 'UoaIdentityMappingError' }
}
