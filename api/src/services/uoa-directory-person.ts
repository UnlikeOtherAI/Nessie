import type { PrismaClient } from '@prisma/client'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { UserRecord } from '../contracts/users-presence.js'
import { asTeamPerson, guestRosterSubjects, listTeamMembers, UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps } from '@nessie/team-admin'
import { listUoaUsersForTeam } from './users.js'

/** Resolve one changed subject under its reader's original, exact selected-team proof. */
export const readUoaDirectoryPerson = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; viewerUserId: string;
    isAdmin: boolean; identity: UoaSessionIdentity; subject: string },
  deps: UoaRosterDeps = {},
): Promise<UserRecord | null> => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } }, select: { externalOrgId: true, externalTeamId: true } })
  if (!team?.externalOrgId || !team.externalTeamId || input.identity.organizationId !== team.externalOrgId
    || input.identity.teamId !== team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team proof is unavailable.')
  }
  invalidateUoaLiveCaches(team.externalOrgId)
  const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
  // A guest hears only about the people they work with.
  const onlySubjects = await guestRosterSubjects(prisma, { teamId: input.teamId, subject: input.identity.subject })
  if (onlySubjects && !onlySubjects.includes(input.subject)) return null
  const page = await listTeamMembers(target,
    { subjectIds: [input.subject], status: 'ACTIVE', limit: 100, includeGuests: true },
    await withUoaRosterSubjectAssertion(target, input.identity, deps))
  if (page.meta.hasMore || page.items.some((person) => person.uoaSub !== input.subject) || page.items.length > 1) {
    throw new UoaRosterUnavailableError('UnlikeOtherAI returned an invalid exact-person response.')
  }
  const member = page.items.map(asTeamPerson)[0]
  if (!member || member.status !== 'ACTIVE' || !member.orgRole) return null
  // Existing authority owner creates only a stable principal reference.
  const record = (await listUoaUsersForTeam(prisma, input.organizationId, input.teamId, [member]))[0]
  if (!record) return null
  const channels = await prisma.channelMember.findMany({ where: { userId: record.id,
    channel: { organizationId: input.organizationId, teamId: input.teamId,
      ...(input.isAdmin ? {} : { members: { some: { userId: input.viewerUserId } } }) } },
  select: { channelId: true } })
  const visible = new Set(channels.map((entry) => entry.channelId))
  return { ...record, uoaSub: member.uoaSub, channelIds: record.channelIds.filter((id) => visible.has(id)) }
}
