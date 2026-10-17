import type { PrismaClient } from '@prisma/client'
import { parseLinearBoardConfig } from '@nessie/schemas'
import { resolveProjectAccess } from './project-access.js'
import type { ProjectViewer } from './project-structure.js'

/** Read grants include public projects; modifier membership must never stand in for this decision. */
export const linearReadableProjectIds = async (
  prisma: PrismaClient, boardId: string, viewer: ProjectViewer,
): Promise<string[] | undefined> => {
  const board = await prisma.board.findUnique({ where: { id: boardId },
    select: { managedSource: { select: { linearBoardConfig: true } } } })
  const config = parseLinearBoardConfig(board?.managedSource?.linearBoardConfig)
  if (!config) return undefined
  const ids = [...new Set([config.fallback.projectId, ...config.projectRoutes.map(route => route.projectId)])]
  const access = await Promise.all(ids.map(async id =>
    await resolveProjectAccess(prisma, viewer, id) === 'full' ? id : null))
  return access.filter((id): id is string => id !== null)
}
