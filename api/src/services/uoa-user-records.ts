import type { PrismaClient } from '@prisma/client'
import { parseUserId, type UserRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { listTeamMembers, resolveUoaPersonDisplays, withUoaRosterSubjectAssertion,
  UoaRosterIdentityError, UoaRosterUnavailableError, type UoaPersonDisplay } from '@nessie/team-admin'

type DirectoryInput = { organizationId: string; teamId: string; viewerUserId: string;
  isAdmin: boolean; identity: UoaSessionIdentity }

export const resolvePersonDirectoryTeam = async (prisma: PrismaClient, input: DirectoryInput) => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } },
  select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has no UnlikeOtherAI binding.')
  }
  if (input.identity.organizationId !== team.externalOrgId || input.identity.teamId !== team.externalTeamId) {
    throw new UoaRosterIdentityError('The identity does not belong to the selected team.')
  }
  return { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
}

const presentPerson = async (
  prisma: PrismaClient, input: DirectoryInput, person: UoaPersonDisplay,
): Promise<UserRecord> => {
  // A stable subject is the only UOA-owned fact persisted by the relying party.
  const user = await prisma.user.upsert({ where: { uoaSub: person.subject },
    create: { uoaSub: person.subject }, update: {}, select: { id: true, createdAt: true, updatedAt: true } })
  const channels = await prisma.channelMember.findMany({ where: { userId: user.id, channel: {
    organizationId: input.organizationId, teamId: input.teamId,
    ...(input.isAdmin ? {} : { members: { some: { userId: input.viewerUserId } } }),
  } }, select: { channelId: true } })
  return { id: parseUserId(user.id), uoaSub: person.subject, email: person.email,
    displayName: person.displayName, role: person.orgRole ?? person.role,
    channelIds: channels.map((member) => member.channelId),
    createdAt: user.createdAt.toISOString(), updatedAt: user.updatedAt.toISOString() }
}

export const readUoaDirectoryPerson = async (
  prisma: PrismaClient, input: DirectoryInput & { subject: string },
): Promise<UserRecord | null> => {
  const team = await resolvePersonDirectoryTeam(prisma, input)
  const person = (await resolveUoaPersonDisplays({ ...team, subjects: [input.subject], identity: input.identity }))
    .get(input.subject)
  return person?.status === 'ACTIVE' ? presentPerson(prisma, input, person) : null
}

/** Initial selected-team collection; subsequent notifications use the exact-subject read above. */
export const listUoaTeamDirectory = async (prisma: PrismaClient, input: DirectoryInput): Promise<UserRecord[]> => {
  const team = await resolvePersonDirectoryTeam(prisma, input)
  const deps = withUoaRosterSubjectAssertion(team, input.identity)
  const rows: UserRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const page = await listTeamMembers(team, { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }, deps)
    for (const member of page.items) {
      rows.push(await presentPerson(prisma, input, { subject: member.uoaSub, status: 'ACTIVE',
        displayName: member.displayName ?? null, email: member.email, avatarUrl: member.avatarImageUrl ?? '',
        role: member.role, orgRole: member.orgRole }))
    }
    if (!page.meta.hasMore) return rows
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}
