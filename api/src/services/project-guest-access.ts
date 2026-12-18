import { Prisma, type PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import type { GuestProjectRef, TeamInvitationRecord } from '@nessie/schemas'
import { endStandingPoliciesForAuthorInTransaction } from '@nessie/team-admin'

import { guestEligibleProjectWhere, lockGuestSetup, projectsInviterMayShare } from './guest-setup.js'

/**
 * What an owner or admin changes about a project guest
 * (docs/standards/project-guests.md). UnlikeOtherAI holds the
 * guest standing; everything here is Nessie's own project membership.
 */

type Actor = { requestId: string; userId: string }

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

const projectRefs = async (
  db: Pick<PrismaClient, 'project'>,
  projectIds: readonly string[],
): Promise<Map<string, GuestProjectRef>> => {
  if (projectIds.length === 0) return new Map()
  const rows = await db.project.findMany({
    where: { id: { in: [...new Set(projectIds)] }, deletedAt: null },
    select: { id: true, name: true },
  })
  return new Map(rows.map((row) => [row.id, { id: row.id, name: row.name }]))
}

/** The projects of the team this person may hand to a guest, by name. */
export const listShareableProjects = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<GuestProjectRef[]> =>
  prisma.project.findMany({
    where: {
      organizationId: input.organizationId,
      ...guestEligibleProjectWhere(input.teamId),
      OR: [{ visibility: 'public' }, { members: { some: { userId: input.userId } } }],
    },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })

/** Each guest's projects in the team, by local user id. */
export const readGuestProjects = async (
  prisma: Pick<PrismaClient, 'projectMember'>,
  input: { teamId: string; userIds: readonly string[] },
): Promise<Map<string, GuestProjectRef[]>> => {
  const byUser = new Map<string, GuestProjectRef[]>()
  if (input.userIds.length === 0) return byUser
  const rows = await prisma.projectMember.findMany({
    where: { userId: { in: [...input.userIds] }, project: guestEligibleProjectWhere(input.teamId) },
    select: { userId: true, project: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  })
  for (const row of rows) {
    byUser.set(row.userId, [...byUser.get(row.userId) ?? [], row.project])
  }
  return byUser
}

/** Pending guest invitations of the team carry the projects they share. */
export const withGuestInvitationProjects = async (
  prisma: Pick<PrismaClient, 'projectGuestInvitation' | 'project'>,
  teamId: string,
  items: TeamInvitationRecord[],
): Promise<TeamInvitationRecord[]> => {
  const references = items.flatMap((item) => item.clientReference ? [item.clientReference] : [])
    .filter((reference) => UUID.test(reference))
  if (references.length === 0) return items
  const stored = await prisma.projectGuestInvitation.findMany({
    where: { teamId, reference: { in: references } },
    select: { reference: true, projectIds: true },
  })
  if (stored.length === 0) return items
  const refs = await projectRefs(prisma, stored.flatMap((row) => row.projectIds))
  const projectsByReference = new Map(stored.map((row) => [row.reference,
    row.projectIds.flatMap((id) => refs.get(id) ?? [])]))
  return items.map((item) => {
    const projects = item.clientReference ? projectsByReference.get(item.clientReference) : undefined
    return projects ? { ...item, guest: { projects } } : item
  })
}

const UNUSED_INVITATION_MS = 90 * 24 * 60 * 60 * 1000

/**
 * Forgets which projects old invitations shared once nobody can use them: the
 * ones UnlikeOtherAI no longer lists (declined, withdrawn, replaced) that have
 * sat unused for 90 days. The wait is for somebody who accepted but has not
 * opened Nessie yet; their projects are read here at their first sign-in.
 */
export const forgetUnusedGuestInvitations = async (
  prisma: Pick<PrismaClient, 'projectGuestInvitation'>,
  input: { teamId: string; listed: readonly TeamInvitationRecord[]; now?: Date },
): Promise<void> => {
  await prisma.projectGuestInvitation.deleteMany({ where: {
    teamId: input.teamId,
    createdAt: { lt: new Date((input.now ?? new Date()).getTime() - UNUSED_INVITATION_MS) },
    reference: { notIn: input.listed.flatMap((item) =>
      item.clientReference && UUID.test(item.clientReference) ? [item.clientReference] : []) },
  } })
}

const removeFromProjectsInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; userId: string; projectWhere: Prisma.ProjectWhereInput; actor: Actor },
): Promise<number> => {
  const { userId, projectWhere } = input
  const removed = await tx.projectMember.deleteMany({ where: { userId, project: projectWhere } })
  // Direct messages are the two people's own, and keep their names for whoever stays.
  await tx.channelMember.deleteMany({ where: { userId, channel: { type: { not: 'dm' }, project: { is: projectWhere } } } })
  await tx.knowledgeSpaceMember.deleteMany({ where: { userId, space: { project: { is: projectWhere } } } })
  if (removed.count > 0) {
    // Out of a project, they may no longer edit its boards: machine access they gave its triggers ends.
    await endStandingPoliciesForAuthorInTransaction(tx, {
      actor: input.actor, organizationId: input.organizationId, userId,
    })
  }
  return removed.count
}

export type SetGuestProjectsResult =
  | { ok: true; projects: GuestProjectRef[] }
  | { ok: false; reason: 'not_a_guest' | 'project_not_shareable' }

/**
 * Makes a guest's projects in the team exactly `projectIds`. A project added
 * must be one the actor may share; one removed takes the guest's rooms and
 * document spaces in it with it.
 */
export const setGuestProjects = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; guestUserId: string; actor: Actor; projectIds: string[] },
): Promise<SetGuestProjectsResult> => {
  const { organizationId, teamId, guestUserId } = input
  return prisma.$transaction(async (tx) => {
    await lockGuestSetup(tx, teamId, guestUserId)
    const setup = await tx.guestSetup.findUnique({
      where: { teamId_userId: { teamId, userId: guestUserId } }, select: { standingId: true },
    })
    if (!setup?.standingId) return { ok: false, reason: 'not_a_guest' } as const
    const current = await tx.projectMember.findMany({
      where: { userId: guestUserId, project: projectInTeamWhere(teamId, null) },
      select: { projectId: true },
    })
    const currentIds = new Set(current.map((row) => row.projectId))
    const added = input.projectIds.filter((id) => !currentIds.has(id))
    const shareable = await projectsInviterMayShare(tx, {
      organizationId, teamId, inviterUserId: input.actor.userId, projectIds: added,
    })
    if (shareable.length !== added.length) return { ok: false, reason: 'project_not_shareable' } as const
    const removed = [...currentIds].filter((id) => !input.projectIds.includes(id))
    if (removed.length > 0) {
      await removeFromProjectsInTransaction(tx, {
        organizationId, userId: guestUserId, actor: input.actor,
        projectWhere: { id: { in: removed }, AND: [projectInTeamWhere(teamId, null)] },
      })
    }
    if (added.length > 0) {
      await tx.projectMember.createMany({
        data: added.map((projectId) => ({ projectId, userId: guestUserId, role: 'member' as const })),
        skipDuplicates: true,
      })
    }
    const projects = await readGuestProjects(tx, { teamId, userIds: [guestUserId] })
    return { ok: true, projects: projects.get(guestUserId) ?? [] } as const
  })
}

/**
 * Ends a guest's access in the team before UnlikeOtherAI is asked to remove
 * them, so the next request is refused whether or not UOA's change reaches
 * Nessie: their projects, rooms and document spaces in the team go, and so
 * does the standing admission needs. The row itself stays, so nothing reads
 * them as a member of the whole team meanwhile. A person who is not a guest
 * here is left alone. Their work stays under their name.
 */
export const endGuestAccess = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; actor: Actor },
): Promise<boolean> =>
  prisma.$transaction(async (tx) => {
    await lockGuestSetup(tx, input.teamId, input.userId)
    const where = { teamId_userId: { teamId: input.teamId, userId: input.userId } }
    const current = await tx.guestSetup.findUnique({ where, select: { standingId: true } })
    if (!current) return false
    if (current.standingId) await tx.guestSetup.update({
      where, data: { standingId: null, endedStandingId: current.standingId },
    })
    await removeFromProjectsInTransaction(tx, {
      organizationId: input.organizationId, userId: input.userId, actor: input.actor,
      projectWhere: projectInTeamWhere(input.teamId, null),
    })
    return true
  })
