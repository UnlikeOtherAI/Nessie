import { channelRoomTeamId } from '@nessie/db'
import { isHostAllowedForResidency } from '@nessie/schemas'
import { resolveModelResidency } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'

type Db = PrismaClient | Prisma.TransactionClient

/**
 * A model profile names a model; an assignment runs on it only while its host
 * is one the target run's team residency admits. Otherwise the profile is
 * skipped and the run answers on its agent's tier, which never leaves the
 * residency. Dispatch and admission ask this one function, so an assignment
 * admitted at dispatch is the one admission expects.
 *
 * The team is the target agent's, else the room the assignment runs in, as
 * `organisationModelTeamId` decides for every run.
 */
export const profileRouteWithinResidency = async <Route extends { provider: string }>(
  prisma: Db,
  input: {
    organizationId: string
    agentId: string
    channelId: string
    route: Route | undefined
  },
): Promise<Route | undefined> => {
  if (!input.route) return undefined
  const [agent, channel] = await Promise.all([
    prisma.agent.findUniqueOrThrow({ where: { id: input.agentId }, select: { teamId: true } }),
    prisma.channel.findUniqueOrThrow({
      where: { id: input.channelId }, select: { project: { select: { teamId: true } }, teamId: true },
    }),
  ])
  const residency = await resolveModelResidency(prisma, {
    organizationId: input.organizationId,
    teamId: agent.teamId ?? channelRoomTeamId(channel),
  })
  return isHostAllowedForResidency(residency, input.route.provider) ? input.route : undefined
}
