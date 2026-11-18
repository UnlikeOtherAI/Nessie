import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerAttribution } from '@nessie/runtime'

/**
 * Only a newly created, unfinished install may cross this teardown. Unlike
 * ordinary agent deletion it removes its Documents home before the ownership
 * link can be detached, so imported pages cannot become orphan team content.
 */
export const removeUnfinishedAgentInstall = async (
  prisma: PrismaClient,
  files: FileService,
  input: {
    agentId: string
    attachmentIds: readonly string[]
    attribution: LedgerAttribution
    homeChannelId: string | null
    organizationId: string
    /** Null only for an agent made in an installation with no team. */
    teamId: string | null
  },
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.knowledgeSpace.deleteMany({ where: {
      ownerAgentId: input.agentId, organizationId: input.organizationId,
    } })
    await tx.agent.deleteMany({ where: {
      id: input.agentId, organizationId: input.organizationId, teamId: input.teamId,
    } })
    if (input.homeChannelId) await tx.channel.deleteMany({ where: {
      id: input.homeChannelId, organizationId: input.organizationId,
      ...(input.teamId ? { teamId: input.teamId } : {}),
    } })
  })
  const failures: unknown[] = []
  for (const attachmentId of input.attachmentIds) {
    try {
      await files.delete(attachmentId, input.organizationId, input.attribution)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, 'An unfinished install’s staged files could not be removed')
  }
}
