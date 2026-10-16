import type { PrismaClient } from '@prisma/client'
import type { TeamMemberRecord, UoaSessionIdentity } from '@nessie/schemas'
import { listTeamMembers } from './uoa-org-roster-pages.js'
import {
  UoaRosterIdentityError, UoaRosterUnavailableError,
  withUoaRosterSubjectAssertion, type UoaRosterDeps,
} from './uoa-org-roster.js'

export type LiveTeamPerson = { userId: string }
export type LiveTeamPersonWithName = LiveTeamPerson & { displayName: string | null }

/** Current exact-team roster and display names, never a durable profile projection. */
export const listLiveTeamPeopleWithNames = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPersonWithName[]> => {
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } },
  })
  if (!team) return []
  const externalOrgId = team.project.organization.externalOrgId
  if (!externalOrgId) {
    const members = await prisma.teamMember.findMany({
      where: { teamId: input.teamId, user: { organizationMembers: {
        some: { organizationId: input.organizationId, deactivatedAt: null },
      } } },
      select: { user: { select: { id: true, displayName: true } } },
    })
    return members.map((member) => ({ userId: member.user.id, displayName: member.user.displayName }))
  }
  if (!team.externalTeamId) {
    throw new UoaRosterIdentityError('The selected team has no UnlikeOtherAI team binding.')
  }
  const rosterTeam = { externalOrgId, externalTeamId: team.externalTeamId }
  const subjectDeps = withUoaRosterSubjectAssertion(rosterTeam, input.uoaIdentity, deps)
  const people: TeamMemberRecord[] = []
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const query = { status: 'ACTIVE', limit: 100, ...(cursor ? { cursor } : {}) }
    const page = await listTeamMembers(rosterTeam, query, subjectDeps)
    people.push(...page.items)
    if (!page.meta.hasMore) {
      const principals = await prisma.organizationPrincipal.findMany({
        where: { organizationId: input.organizationId,
          uoaSub: { in: people.map((person) => person.uoaSub) } },
        select: { userId: true, uoaSub: true },
      })
      const ids = new Map(principals.flatMap((principal) => principal.uoaSub
        ? [[principal.uoaSub, principal.userId] as const] : []))
      return people.flatMap((person) => {
        const userId = ids.get(person.uoaSub)
        return userId ? [{ userId, displayName: person.displayName ?? null }] : []
      })
    }
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}

/** Current exact-team recipients, never a durable membership projection. */
export const listLiveTeamPeople = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
  deps: UoaRosterDeps = {},
): Promise<LiveTeamPerson[]> => (await listLiveTeamPeopleWithNames(prisma, input, deps))
  .map(({ userId }) => ({ userId }))
