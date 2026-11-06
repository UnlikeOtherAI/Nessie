import type { BoardSource, PrismaClient } from '@prisma/client'
import type { BoardSourceAdapter, ConnectionContext } from '@nessie/board-sources'
import { parseLinearBoardConfig } from '@nessie/schemas'
import { boardSourceResultAuthorityFor, initializeGitHubRepositoryWorkflow, isGitHubRepositorySource,
  parseStateMapping, refreshLinearSourceSchema } from '@nessie/team-admin'

/** Provider workflow preparation stays beside sync, outside the page/application loop. */
export const refreshBoardSourceWorkflow = async (
  prisma: PrismaClient, source: BoardSource, adapter: BoardSourceAdapter, context: ConnectionContext,
) => {
  const mapping = parseStateMapping(source.stateMapping)
  const container = source.container as Record<string, unknown>
  const sourceAuthority = boardSourceResultAuthorityFor(context)
  if (isGitHubRepositorySource(source) && !mapping.some(state => state.externalStateId === 'open:in_progress')) {
    return initializeGitHubRepositoryWorkflow(prisma, { ...source, sourceAuthority,
      description: await adapter.describeContainer(context, container) })
  }
  if (parseLinearBoardConfig(source.linearBoardConfig)) {
    await refreshLinearSourceSchema(prisma, source.id, await adapter.describeContainer(context, container),
      { originalAuthority: sourceAuthority })
  }
  return mapping
}
