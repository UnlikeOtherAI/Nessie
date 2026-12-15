import type { MemberRole, Prisma, PrismaClient } from '@prisma/client'

import { seedDefaultBoard } from './board-structure.js'
import { organizationTeamsWhere } from './organization-teams.js'

/**
 * Organisation-wide teams (docs/standards/team-model.md → "The team is the data
 * boundary"). A team like any other — its own boundary, nothing of it appears
 * inside another team — whose members are everyone in the organisation.
 *
 * Membership is not a second store: every predicate already reads team
 * membership from `TeamMember` (and its other half, the `ProjectMember` row on
 * the team's own project — `ensureTeamMemberships`), so an active
 * organisation member is projected into those rows. The projection runs when
 * the team is created, when a person signs in or is added to the organisation,
 * and whenever a person enters the team, and its role is always re-derived
 * from the organisation role: the team's owners and admins are the
 * organisation's. Nothing here is written to the identity provider.
 */

type Db = Prisma.TransactionClient

/** The role an organisation role holds in an organisation-wide team. */
export const organizationWideTeamRole = (organizationRole: string): MemberRole =>
  organizationRole === 'owner' ? 'owner' : organizationRole === 'admin' ? 'admin' : 'member'

const organizationWideTeamsWhere = (
  organizationId: string,
  teamId?: string,
): Prisma.TeamWhereInput => ({
  ...organizationTeamsWhere(organizationId),
  organizationWide: true,
  ...(teamId ? { id: teamId } : {}),
})

type MemberProjection = { role: MemberRole; userId: string }

const writeProjection = async (
  db: Db,
  team: { id: string; projectId: string },
  members: readonly MemberProjection[],
): Promise<void> => {
  if (members.length === 0) return
  // createMany + updateMany rather than upserts: race-safe when two entries
  // for one person interleave, and one statement per role for the whole team.
  await db.teamMember.createMany({
    data: members.map((member) => ({ role: member.role, teamId: team.id, userId: member.userId })),
    skipDuplicates: true,
  })
  for (const role of ['owner', 'admin', 'member'] as const) {
    const userIds = members.filter((member) => member.role === role).map((member) => member.userId)
    if (userIds.length === 0) continue
    await db.teamMember.updateMany({
      where: { role: { not: role }, teamId: team.id, userId: { in: userIds } },
      data: { role },
    })
  }
  await db.projectMember.createMany({
    data: members.map((member) => ({ projectId: team.projectId, role: member.role, userId: member.userId })),
    skipDuplicates: true,
  })
}

/**
 * Project one person into the organisation's organisation-wide teams — all of
 * them, or only `teamId`. Nothing when they are not an active member of the
 * organisation. Returns the teams they are now in, each with its own project.
 */
export const projectOrganizationWideMemberships = async (
  db: Db,
  input: { organizationId: string; teamId?: string; userId: string },
): Promise<{ projectId: string; teamId: string }[]> => {
  const organization = await db.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization || organization.externalOrgId !== null) return []
  const member = await db.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
    select: { deactivatedAt: true, role: true },
  })
  if (!member || member.deactivatedAt || !member.role) return []
  const teams = await db.team.findMany({
    where: organizationWideTeamsWhere(input.organizationId, input.teamId),
    select: { id: true, projectId: true },
  })
  const role = organizationWideTeamRole(member.role)
  for (const team of teams) {
    await writeProjection(db, team, [{ role, userId: input.userId }])
  }
  return teams.map((team) => ({ projectId: team.projectId, teamId: team.id }))
}

/** Project every active member of the organisation into one organisation-wide team. */
export const projectOrganizationIntoTeam = async (
  db: Db,
  input: { organizationId: string; teamId: string },
): Promise<void> => {
  const organization = await db.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization || organization.externalOrgId !== null) return
  const team = await db.team.findFirst({
    where: organizationWideTeamsWhere(input.organizationId, input.teamId),
    select: { id: true, projectId: true },
  })
  if (!team) return
  const members = await db.organizationMember.findMany({
    where: { deactivatedAt: null, organizationId: input.organizationId },
    select: { role: true, userId: true },
  })
  await writeProjection(db, team, members.filter((member) => member.role !== null).map((member) => ({
    role: organizationWideTeamRole(member.role!),
    userId: member.userId,
  })))
}

/**
 * Enter an organisation-wide team: the projection for this one person and this
 * one team, in its own transaction. Null when the team is not an
 * organisation-wide team of this organisation or the person is not an active
 * member of it — the caller answers that exactly as it answers any team the
 * person is not in.
 */
export const enterOrganizationWideTeam = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<{ projectId: string; teamId: string } | null> => {
  const [entered] = await prisma.$transaction((tx) => projectOrganizationWideMemberships(tx, input))
  return entered ?? null
}

/**
 * A new team's own environment: its project (which the team owns through
 * `Project.teamId`), the team, the project's first board and its `#general`.
 * The shape an identity-provider team is materialized with
 * (`createTeamEnvironment` in the API), shared so a locally created
 * organisation-wide team is entered exactly the same way.
 */
export const createTeamEnvironmentInTransaction = async (
  tx: Db,
  input: {
    externalOrgId?: string | null
    externalTeamId?: string | null
    name: string | null
    organizationId: string
    organizationWide?: boolean
  },
): Promise<{ channelId: string; projectId: string; teamId: string }> => {
  const project = await tx.project.create({
    data: { name: input.externalTeamId ? 'General' : input.name!, organizationId: input.organizationId },
  })
  await seedDefaultBoard(tx, project)
  const team = await tx.team.create({
    data: {
      externalOrgId: input.externalOrgId ?? null,
      externalTeamId: input.externalTeamId ?? null,
      name: input.externalTeamId ? null : input.name,
      organizationWide: input.externalTeamId ? false : input.organizationWide ?? false,
      projectId: project.id,
    },
  })
  // The anchor project is the new team's own (`Project.teamId`), so the team
  // boundary reaches it without the legacy anchor arm.
  await tx.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channel = await tx.channel.create({
    data: {
      label: 'general',
      slug: 'general',
      organizationId: input.organizationId,
      projectId: project.id,
      teamId: team.id,
      visibility: 'public',
    },
  })
  return { channelId: channel.id, projectId: project.id, teamId: team.id }
}
