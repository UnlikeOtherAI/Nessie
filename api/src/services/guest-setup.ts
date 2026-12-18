import { Prisma, type PrismaClient } from '@prisma/client'
import {
  channelInTeamWhere,
  isTeamGuest,
  knowledgeSpaceInTeamWhere,
  projectInTeamWhere,
} from '@nessie/db'
import type { UoaGuestStanding } from '@nessie/runtime'
import {
  endStandingPoliciesForAuthorInTransaction,
  readTeamInterface,
} from '@nessie/team-admin'

/**
 * Projects of a team a guest may be given (docs/standards/project-guests.md):
 * live, not archived, and not the hidden project that holds the team's own rooms.
 */
export const guestEligibleProjectWhere = (teamId: string): Prisma.ProjectWhereInput => ({
  deletedAt: null,
  archivedAt: null,
  channelRoot: false,
  AND: [projectInTeamWhere(teamId, null)],
})

/**
 * Which of `projectIds` this inviter may still hand to a guest: an eligible
 * project they are a member of, or a public one. A team admin does not read a
 * protected project they are not in, so they cannot give it away either.
 */
export const projectsInviterMayShare = async (
  db: Pick<PrismaClient, 'project'> | Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; inviterUserId: string; projectIds: readonly string[] },
): Promise<string[]> => {
  if (input.projectIds.length === 0) return []
  const projects = await db.project.findMany({
    where: {
      id: { in: [...new Set(input.projectIds)] },
      organizationId: input.organizationId,
      ...guestEligibleProjectWhere(input.teamId),
      OR: [{ visibility: 'public' }, { members: { some: { userId: input.inviterUserId } } }],
    },
    select: { id: true },
  })
  return projects.map((project) => project.id)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const alreadyHandledStanding = async (
  db: Pick<PrismaClient, 'guestSetup'> | Prisma.TransactionClient,
  input: { teamId: string; userId: string; standingId: string },
): Promise<boolean> => {
  const current = await db.guestSetup.findUnique({
    where: { teamId_userId: { teamId: input.teamId, userId: input.userId } },
    select: { standingId: true, endedStandingId: true },
  })
  return current?.standingId === input.standingId || current?.endedStandingId === input.standingId
}

export const lockGuestSetup = (tx: Prisma.TransactionClient, teamId: string, userId: string) =>
  tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${teamId}:${userId}`}, 4870))`)

/**
 * Makes a guest's memberships in the team match the UOA standing they now
 * hold, once per standing. A new standing (a first acceptance, or an
 * invitation back after removal) starts from the chosen projects only: every
 * project, room and document space membership the person held in the team, and
 * every section somebody opened or closed for them, is removed first, so
 * nothing from an earlier membership comes back. Their direct messages with
 * people stay; those with the team's agents do not. Members never come here.
 *
 * It grants nothing by itself: admission needs UOA's live guest standing to
 * match the one recorded here.
 */
export const ensureGuestSetup = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; standing: UoaGuestStanding },
): Promise<void> => {
  const { teamId, userId, standing } = input
  if (await alreadyHandledStanding(prisma, { teamId, userId, standingId: standing.standingId })) return
  const family = await readTeamInterface(prisma, teamId) === 'family'
  await prisma.$transaction(async (tx) => {
    // Set up and end the same standing in a single order.
    await lockGuestSetup(tx, teamId, userId)
    if (await alreadyHandledStanding(tx, { teamId, userId, standingId: standing.standingId })) return
    const reference = standing.clientReference && UUID.test(standing.clientReference)
      ? standing.clientReference : null
    const invitation = reference && !family
      ? await tx.projectGuestInvitation.findFirst({
          where: { reference, teamId },
          select: { invitedByUserId: true, projectIds: true },
        })
      : null
    const projectIds = invitation
      ? await projectsInviterMayShare(tx, {
          organizationId: input.organizationId, teamId, inviterUserId: invitation.invitedByUserId,
          projectIds: invitation.projectIds,
        })
      : []
    // Used once: a later standing (invited again) brings its own reference.
    if (invitation && reference) await tx.projectGuestInvitation.delete({ where: { reference } })
    const removed = await tx.projectMember.deleteMany({ where: { userId, project: projectInTeamWhere(teamId, null) } })
    await tx.channelMember.deleteMany({ where: { userId, channel: {
      AND: [channelInTeamWhere(teamId, null)],
      OR: [{ type: { not: 'dm' } }, { agentBindings: { some: { agent: { teamId: { not: null } } } } }],
    } } })
    await tx.knowledgeSpaceMember.deleteMany({ where: { userId, space: knowledgeSpaceInTeamWhere(teamId, null) } })
    await tx.teamSectionRule.deleteMany({ where: { teamId, subject: userId } })
    if (removed.count > 0) {
      // Out of a project, they may no longer edit its boards: machine access they gave its triggers ends.
      await endStandingPoliciesForAuthorInTransaction(tx, { organizationId: input.organizationId, userId })
    }
    if (projectIds.length > 0) {
      await tx.projectMember.createMany({
        data: projectIds.map((projectId) => ({ projectId, userId, role: 'member' as const })),
        skipDuplicates: true,
      })
    }
    await tx.guestSetup.upsert({
      where: { teamId_userId: { teamId, userId } },
      create: { teamId, userId, standingId: standing.standingId },
      update: { standingId: standing.standingId, setUpAt: new Date() },
    })
  })
}

/**
 * The projects a set-up guest reaches now: their project memberships in the
 * team, read on every request so a removal takes effect at once.
 */
export const readGuestProjectIds = async (
  prisma: Pick<PrismaClient, 'projectMember'>,
  input: { teamId: string; userId: string },
): Promise<string[]> => {
  const rows = await prisma.projectMember.findMany({
    where: { userId: input.userId, project: guestEligibleProjectWhere(input.teamId) },
    select: { projectId: true },
    orderBy: { createdAt: 'asc' },
  })
  return rows.map((row) => row.projectId)
}

/**
 * The project a new session opens: the one asked for when it is one of a
 * guest's, else the first shared with them. Anybody else opens what was asked.
 */
export const guestSessionProject = async (
  prisma: PrismaClient,
  session: { projectId: string; teamId: string; userId: string },
): Promise<string> => {
  if (!await isTeamGuest(prisma, session)) return session.projectId
  const projectIds = await readGuestProjectIds(prisma, session)
  return projectIds.includes(session.projectId) ? session.projectId : projectIds[0] ?? session.projectId
}
