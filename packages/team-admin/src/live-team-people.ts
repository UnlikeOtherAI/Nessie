import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { listOrganisationMembers, withUoaOrgRosterSubjectAssertion } from './uoa-org-members.js'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import {
  UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps,
} from './uoa-org-roster.js'

export type LiveTeamPerson = { userId: string; displayName: string; role: string }

/** Current exact-team recipients, never a durable membership projection. */
export const listLiveTeamPeople = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPerson[]> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalTeamId: true, organizationWide: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return []
  const externalOrgId = team.project.organization.externalOrgId
  if (!externalOrgId) {
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } },
      select: { role: true, user: { select: { id: true, displayName: true } } },
    })
    return members.map((member) => ({ userId: member.user.id,
      displayName: member.user.displayName, role: member.role }))
  }
  if (!team.organizationWide && !team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has no UnlikeOtherAI roster binding.')
  }
  const rosterTeam = { externalOrgId, externalTeamId: team.externalTeamId ?? '' }
  const subjectDeps = team.organizationWide
    ? withUoaOrgRosterSubjectAssertion(externalOrgId, input.uoaIdentity, deps)
    : withUoaRosterSubjectAssertion(rosterTeam, input.uoaIdentity, deps)
  const people: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }
    const page = team.organizationWide
      ? await listOrganisationMembers(externalOrgId, query, subjectDeps)
      : await listTeamMembers(rosterTeam, query, subjectDeps)
    people.push(...page.items)
    if (!page.meta.hasMore) {
      const local = await prisma.user.findMany({
        where: { uoaSub: { in: people.map((person) => person.uoaSub) } },
        select: { id: true, uoaSub: true },
      })
      const ids = new Map(local.map((person) => [person.uoaSub, person.id]))
      return people.flatMap((person) => {
        const userId = ids.get(person.uoaSub)
        return userId ? [{ userId, displayName: person.displayName ?? person.uoaSub,
          role: person.teamRole ?? person.orgRole ?? 'member' }] : []
      })
    }
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}
