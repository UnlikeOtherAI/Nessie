import type { Prisma, PrismaClient } from '@prisma/client'

import { ensureSharedChannelRootInTransaction } from './channel-create.js'

/**
 * A system team: the hidden `systemManaged` Team a system surface's channels
 * hang from — every person's Personal Assistant DM, every global agent's home
 * DMs, an external-agent product's DMs. One per surface per team, keyed by
 * name under that team's channel root and the surface's own advisory lock.
 *
 * It lives under the team's channel-root project
 * (`ensureSharedChannelRootInTransaction`): the one container no person can
 * delete (`deleteProject` refuses a `channelRoot` project), and one whose
 * `Project.teamId` keeps every home inside its team
 * (docs/standards/team-model.md → "The team is the data boundary").
 */
type SystemTeamInput = {
  /** The surface's own advisory-lock key, so two surfaces never serialise on each other. */
  lockKey: string
  name: string
  organizationId: string
  /** The real team whose channel root the system team hangs from. */
  teamId: string
}

/**
 * `ensureSystemTeam` inside a caller's transaction, which then holds the
 * surface's lock until it commits — so a home created after it in the same
 * transaction is serialised with every other ensure of that surface in that team.
 */
export const ensureSystemTeamInTransaction = async (
  tx: Prisma.TransactionClient,
  input: SystemTeamInput,
): Promise<{ projectId: string; teamId: string }> => {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtext(${input.teamId}),
      hashtext(${input.lockKey})
    )
  `
  const root = await ensureSharedChannelRootInTransaction(tx, {
    organizationId: input.organizationId,
    teamId: input.teamId,
  })
  const existing = await tx.team.findFirst({
    where: { name: input.name, projectId: root.projectId, systemManaged: true },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
  if (existing) return { projectId: root.projectId, teamId: existing.id }

  const team = await tx.team.create({
    data: {
      name: input.name,
      projectId: root.projectId,
      systemManaged: true,
    },
    select: { id: true },
  })
  return { projectId: root.projectId, teamId: team.id }
}

export const ensureSystemTeam = async (
  prisma: PrismaClient,
  input: SystemTeamInput,
): Promise<string> =>
  prisma.$transaction(async (tx) => (await ensureSystemTeamInTransaction(tx, input)).teamId)
