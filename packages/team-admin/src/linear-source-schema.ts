import type { PrismaClient } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import { parseLinearBoardConfig, type PutLinearBoardConfigBody } from '@nessie/schemas'
import { putLinearBoardConfiguration } from './linear-board-configuration.js'
import { readLinearSourceAuthority } from './linear-source-authority.js'

/** Polling reuses the owner's exact route choices; discovery never invents a new owning project. */
export const refreshLinearSourceSchema = async (
  prisma: PrismaClient, sourceId: string, description: ContainerDescription,
): Promise<boolean> => {
  const source = await prisma.boardSource.findUnique({ where: { id: sourceId } })
  const config = parseLinearBoardConfig(source?.linearBoardConfig)
  if (!source || source.provider !== 'linear' || !config) return false
  const authority = await readLinearSourceAuthority(prisma, sourceId)
  const ids = [config.aggregateBoardId, config.fallback.boardId, ...config.projectRoutes.map(row => row.boardId)]
  const boards = await prisma.board.findMany({ where: { id: { in: ids }, organizationId: source.organizationId,
    managedSourceId: sourceId, archivedAt: null }, select: { id: true, projectId: true, name: true } })
  const byId = new Map(boards.map(board => [board.id, board]))
  const destination = (boardId: string) => {
    const board = byId.get(boardId)
    if (!board) throw new Error('LINEAR_DESTINATION_CHANGED')
    return { boardId, projectId: board.projectId, name: board.name }
  }
  const body: PutLinearBoardConfigBody = { aggregate: destination(config.aggregateBoardId),
    fallback: destination(config.fallback.boardId), projectIds: config.projectIds,
    projectRoutes: config.projectRoutes.map(route => ({ ...destination(route.boardId),
      externalProjectId: route.externalProjectId })) }
  await putLinearBoardConfiguration(prisma, { sourceId, viewer: authority.viewer, body, description,
    refreshConfiguration: config, refreshAuthority: () => readLinearSourceAuthority(prisma, sourceId) })
  return true
}
