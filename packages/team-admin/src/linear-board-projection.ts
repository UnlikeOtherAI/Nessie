import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { BoardColumnStateBindingsSchema, parseLinearBoardConfig } from '@nessie/schemas'

type Db = PrismaClient | Prisma.TransactionClient
const empty: Prisma.TaskWhereInput = { id: { in: [] } }

/**
 * Current source-owned membership only. A local pin, stale route, different team or arbitrary
 * managed board never widens the canonical task pool. Callers must intersect canonical access
 * before pagination; an aggregate without an explicit access predicate returns no cards.
 */
export const readLinearBoardProjection = async (
  db: Db,
  boardId: string,
  accessibleProjectIds?: readonly string[],
): Promise<{ aggregate: boolean; where: Prisma.TaskWhereInput } | null> => {
  const board = await db.board.findUnique({ where: { id: boardId }, select: {
    id: true, projectId: true, organizationId: true, managedSourceId: true,
    managedSource: { select: { id: true, projectId: true, organizationId: true, linearBoardConfig: true } },
    columns: { select: { id: true, stateBindings: true } },
  } })
  if (!board?.managedSourceId) return null
  const source = board.managedSource
  const config = parseLinearBoardConfig(source?.linearBoardConfig)
  const aggregate = config?.aggregateBoardId === board.id
  if (!source || !config || source.organizationId !== board.organizationId) return { aggregate, where: empty }
  if (aggregate && accessibleProjectIds === undefined) return { aggregate, where: empty }
  const teamId = await projectOwningTeamId(db, source.projectId)
  if (!teamId || await projectOwningTeamId(db, board.projectId) !== teamId) return { aggregate, where: empty }
  const routes = [{ ...config.fallback, externalProjectId: null }, ...config.projectRoutes]
  const allowed = new Set(accessibleProjectIds ?? routes.map((route) => route.projectId))
  const routeClauses: Prisma.TaskWhereInput[] = []
  for (const route of routes) {
    if (!allowed.has(route.projectId) || await projectOwningTeamId(db, route.projectId) !== teamId) continue
    if (!aggregate && (route.boardId !== board.id || route.projectId !== board.projectId)) continue
    const externalProjectId = route.externalProjectId
    if (config.projectIds && (!externalProjectId || !config.projectIds.includes(externalProjectId))) continue
    routeClauses.push({ projectId: route.projectId, boardId: route.boardId, externalLink: { is: {
      sourceId: source.id, remoteProjectKnown: true,
      ...(externalProjectId ? { remoteProjectId: externalProjectId } : { OR: [
        { remoteProjectId: null },
        { remoteProjectId: { notIn: config.projectRoutes.map((row) => row.externalProjectId) } },
      ] }),
    } } })
  }
  const states: Prisma.TaskWhereInput[] = []
  for (const column of board.columns) {
    const bindings = BoardColumnStateBindingsSchema.safeParse(column.stateBindings)
    if (!bindings.success) continue
    for (const binding of bindings.data) {
      if (binding.sourceId !== source.id) continue
      states.push({ externalLink: { is: { sourceId: source.id, remoteStateId: binding.externalStateId } },
        placements: { some: { boardId: board.id, columnId: column.id, sourceId: source.id } } })
    }
  }
  return { aggregate, where: { AND: [{ OR: routeClauses }, { OR: states }] } }
}
