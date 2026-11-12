import type { PrismaClient } from '@prisma/client'
import { browserTeamForChannel } from '@nessie/browser-cloud'

/** A browser destination must belong to the human's explicitly selected team. */
export const browserTeamForThread = async (
  prisma: Pick<PrismaClient, 'channel'>,
  input: { channelId: string; organizationId: string; selectedTeamId: string | null | undefined },
): Promise<string | null> => {
  if (!input.selectedTeamId) return null
  const team = await browserTeamForChannel(prisma, input)
  return team === input.selectedTeamId ? team : null
}
