import type { PrismaClient } from '@prisma/client'

/**
 * Which team's browser sessions a conversation's work uses.
 *
 * The team is the data boundary (docs/standards/team-model.md): a login store
 * belongs to one team, and the team of a conversation is the owning team of
 * its channel's project — an assistant home or a direct message is in its
 * team's channel root like any room. A project-free Clients room uses its
 * explicit owning team.
 *
 * Null when the channel is not this organisation's or its project names no
 * team; callers answer that exactly as a missing browser.
 */
export const browserTeamForChannel = async (
  prisma: Pick<PrismaClient, 'channel'>,
  input: { channelId: string; organizationId: string },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: { id: input.channelId, organizationId: input.organizationId },
    select: { systemChannelType: true, teamId: true, project: { select: { teamId: true } } },
  })
  return channel?.systemChannelType === 'client_channel'
    ? channel.teamId : channel?.project?.teamId ?? null
}
