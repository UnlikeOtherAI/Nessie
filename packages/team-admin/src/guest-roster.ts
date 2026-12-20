import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import { isUoaGuestRole, type TeamMemberRecord, type UoaSessionIdentity } from '@nessie/schemas'

import { listTeamMembers } from './uoa-org-roster-pages.js'
import { UoaRosterUnavailableError, withUoaRosterSubjectAssertion, type UoaRosterDeps,
  type UoaRosterPage, type UoaRosterTeam } from './uoa-org-roster.js'

const PAGE_SIZE = 100
const MAX_PAGES = 50

type RosterPrisma = Pick<PrismaClient, 'user'>

/**
 * The people a guest of the team works with, by UnlikeOtherAI subject: those in
 * their projects, in the rooms they can open there, and in their direct
 * messages (docs/standards/project-guests.md). Null when the viewer is not a
 * guest, whose people are the whole team.
 */
export const guestRosterSubjects = async (
  prisma: RosterPrisma,
  input: { teamId: string; subject: string | undefined },
): Promise<string[] | null> => {
  const { teamId, subject } = input
  if (!subject) return null
  const guest = await prisma.user.findFirst({
    where: { uoaSub: subject, guestSetups: { some: { teamId } } }, select: { id: true },
  })
  if (!guest) return null
  const people = await prisma.user.findMany({
    where: { uoaSub: { not: null }, OR: [
      { id: guest.id },
      { projectMembers: { some: { project: {
        AND: [projectInTeamWhere(teamId, guest.id)], channelRoot: false, deletedAt: null } } } },
      { channelMembers: { some: { channel: {
        AND: [channelInTeamWhere(teamId, guest.id),
          { OR: [{ visibility: 'public' }, { members: { some: { userId: guest.id } } }] }],
        deletedAt: null } } } },
    ] },
    select: { uoaSub: true },
  })
  return people.flatMap((person) => person.uoaSub ? [person.uoaSub] : []).sort()
}

/** The guests of the team who are not in this project, so can open nothing in it. */
export const guestsOutsideProject = async (
  prisma: RosterPrisma, input: { teamId: string; projectId: string },
): Promise<Set<string>> => {
  const guests = await prisma.user.findMany({
    where: { guestSetups: { some: { teamId: input.teamId } },
      projectMembers: { none: { projectId: input.projectId } } },
    select: { id: true },
  })
  return new Set(guests.map((guest) => guest.id))
}

/** Somebody UnlikeOtherAI lists as a guest of the team. */
export const isGuestRosterRow = (person: Pick<TeamMemberRecord, 'teamRole'>): boolean => isUoaGuestRole(person.teamRole)

/** A guest works in the team as an ordinary member; `teamRole` still says they are one. */
export const asTeamPerson = (person: TeamMemberRecord): TeamMemberRecord =>
  isUoaGuestRole(person.orgRole) ? { ...person, orgRole: 'member' } : person

/**
 * How one viewer reads their team's people: as themselves, or, for a guest, as
 * Nessie itself and only the people they work with, since UnlikeOtherAI answers
 * no roster read made as a guest.
 */
export const teamRosterDeps = async (
  team: UoaRosterTeam,
  identity: UoaSessionIdentity | undefined,
  onlySubjects: readonly string[] | null,
  deps: UoaRosterDeps,
): Promise<UoaRosterDeps> => onlySubjects ? deps : withUoaRosterSubjectAssertion(team, identity, deps)

/**
 * Every active person of the team this viewer may see, page by page, guests
 * included. A repeated cursor or a team of more than fifty pages is an
 * incomplete answer and says so.
 */
export async function* teamPeoplePages(
  prisma: RosterPrisma,
  input: { teamId: string; team: UoaRosterTeam; identity: UoaSessionIdentity | undefined },
  deps: UoaRosterDeps,
  requireCompletePage = false,
): AsyncGenerator<UoaRosterPage<TeamMemberRecord, unknown>> {
  const { team, teamId, identity } = input
  const onlySubjects = await guestRosterSubjects(prisma, { teamId, subject: identity?.subject })
  const readDeps = await teamRosterDeps(team, identity, onlySubjects, deps)
  const base = { status: 'ACTIVE', limit: PAGE_SIZE, includeGuests: true }
  if (onlySubjects) {
    for (let start = 0; start < onlySubjects.length; start += PAGE_SIZE) {
      const page = await listTeamMembers(team, { ...base, subjectIds: onlySubjects.slice(start, start + PAGE_SIZE) },
        readDeps, requireCompletePage)
      if (page.meta.hasMore) throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
      yield { ...page, items: page.items.map(asTeamPerson), meta: { ...page.meta, total: undefined } }
    }
    return
  }
  const cursors = new Set<string>()
  let cursor: string | undefined
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const page = await listTeamMembers(team, { ...base, ...(cursor ? { cursor } : {}) }, readDeps, requireCompletePage)
    yield { ...page, items: page.items.map(asTeamPerson) }
    if (!page.meta.hasMore) return
    const next = page.meta.nextCursor
    if (!next || cursors.has(next)) break
    cursors.add(next)
    cursor = next
  }
  throw new UoaRosterUnavailableError('UnlikeOtherAI returned an incomplete team roster.')
}

/** `teamPeoplePages`, all of them. */
export const listActiveTeamPeople = async (
  prisma: RosterPrisma,
  input: { teamId: string; team: UoaRosterTeam; identity: UoaSessionIdentity | undefined },
  deps: UoaRosterDeps,
): Promise<TeamMemberRecord[]> => {
  const people: TeamMemberRecord[] = []
  for await (const page of teamPeoplePages(prisma, input, deps)) people.push(...page.items)
  return people
}
