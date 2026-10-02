import type { PrismaClient } from '@prisma/client'

/**
 * Which team's browser sessions a conversation's work uses.
 *
 * The team is the data boundary (docs/standards/team-model.md): a login store
 * belongs to one team, and the team of a conversation is the owning team of
 * its channel's project. A channel under the organisation's shared root — an
 * assistant home, a direct message — has no owning team yet, so the selected
 * team stands in: the run's own `tenant.teamId` in the worker, the request's
 * in the API. That fallback goes when the root is per team.
 *
 * Null when the channel is not this organisation's or no team can be named;
 * callers answer that exactly as a missing browser.
 */
export const browserTeamForChannel = async (
  prisma: Pick<PrismaClient, 'channel'>,
  input: { channelId: string; organizationId: string; selectedTeamId: string | null | undefined },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: { id: input.channelId, organizationId: input.organizationId },
    select: { project: { select: { teamId: true } } },
  })
  if (!channel) return null
  return channel.project.teamId ?? input.selectedTeamId ?? null
}
