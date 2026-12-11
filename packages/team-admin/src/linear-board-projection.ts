import { Prisma, type PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { BoardColumnStateBindingsSchema, parseLinearBoardConfig } from '@nessie/schemas'

type Db = PrismaClient | Prisma.TransactionClient
const empty: Prisma.TaskWhereInput = { id: { in: [] } }

export type LinearBoardProjection = {
  boardId: string
  sourceId: string
  aggregate: boolean
  routes: {
    projectId: string
    boardId: string
    externalProjectId: string | null
    otherExternalProjectIds: string[]
  }[]
  states: { columnId: string; externalStateId: string }[]
}

/**
 * Current source-owned membership resolved once for both renderers below: a
 * local pin, stale route, different team or arbitrary managed board never
 * widens the canonical task pool. Callers must intersect canonical access
 * before pagination; an aggregate without an explicit access predicate returns
 * no cards.
 */
export const resolveLinearBoardProjection = async (
  db: Db,
  boardId: string,
  accessibleProjectIds?: readonly string[],
): Promise<LinearBoardProjection | null> => {
  const board = await db.board.findUnique({ where: { id: boardId }, select: {
    id: true, projectId: true, organizationId: true, managedSourceId: true,
    managedSource: { select: { id: true, projectId: true, organizationId: true, linearBoardConfig: true } },
    columns: { select: { id: true, stateBindings: true } },
  } })
  if (!board?.managedSourceId) return null
  const source = board.managedSource
  const config = parseLinearBoardConfig(source?.linearBoardConfig)
  const aggregate = config?.aggregateBoardId === board.id
  const none = (): LinearBoardProjection => ({
    boardId: board.id, sourceId: board.managedSourceId!, aggregate, routes: [], states: [],
  })
  if (!source || !config || source.organizationId !== board.organizationId) return none()
  if (aggregate && accessibleProjectIds === undefined) return none()
  const teamId = await projectOwningTeamId(db, source.projectId)
  if (!teamId || await projectOwningTeamId(db, board.projectId) !== teamId) return none()
  const configured = [{ ...config.fallback, externalProjectId: null }, ...config.projectRoutes]
  const allowed = new Set(accessibleProjectIds ?? configured.map((route) => route.projectId))
  const routes: LinearBoardProjection['routes'] = []
  for (const route of configured) {
    if (!allowed.has(route.projectId) || await projectOwningTeamId(db, route.projectId) !== teamId) continue
    if (!aggregate && (route.boardId !== board.id || route.projectId !== board.projectId)) continue
    const externalProjectId = route.externalProjectId
    if (config.projectIds && (!externalProjectId || !config.projectIds.includes(externalProjectId))) continue
    routes.push({
      projectId: route.projectId,
      boardId: route.boardId,
      externalProjectId,
      otherExternalProjectIds: config.projectRoutes.map((row) => row.externalProjectId),
    })
  }
  const states: LinearBoardProjection['states'] = []
  for (const column of board.columns) {
    const bindings = BoardColumnStateBindingsSchema.safeParse(column.stateBindings)
    if (!bindings.success) continue
    for (const binding of bindings.data) {
      if (binding.sourceId !== source.id) continue
      states.push({ columnId: column.id, externalStateId: binding.externalStateId })
    }
  }
  return { boardId: board.id, sourceId: source.id, aggregate, routes, states }
}

const routeProjectMatch = (route: LinearBoardProjection['routes'][number]): Prisma.Sql => {
  const projectMatch = route.externalProjectId
    ? Prisma.sql`tel.remote_project_id = ${route.externalProjectId}`
    : route.otherExternalProjectIds.length > 0
      ? Prisma.sql`(tel.remote_project_id IS NULL OR tel.remote_project_id NOT IN (${Prisma.join(
          route.otherExternalProjectIds,
        )}))`
      : Prisma.sql`TRUE`
  return Prisma.sql`(t.project_id = ${route.projectId}::uuid AND t.board_id = ${route.boardId}::uuid
    AND ${projectMatch})`
}

export const linearBoardProjectionSql = (projection: LinearBoardProjection): Prisma.Sql => {
  const { boardId, sourceId, routes, states } = projection
  const routeMatch = routes.length === 0
    ? Prisma.sql`FALSE`
    : Prisma.sql`tel.remote_project_known = true AND (${Prisma.join(routes.map(routeProjectMatch), ' OR ')})`
  const stateMatch = states.length === 0
    ? Prisma.sql`FALSE`
    : Prisma.sql`(${Prisma.join(states.map((state) => Prisma.sql`EXISTS (
        SELECT 1 FROM task_board_placements tbp
        WHERE tbp.task_id = t.id AND tbp.board_id = ${boardId}::uuid
          AND tbp.column_id = ${state.columnId}::uuid AND tbp.source_id = ${sourceId}::uuid
          AND tel.remote_state_id = ${state.externalStateId}
      )`), ' OR ')})`
  return Prisma.sql`EXISTS (
    SELECT 1 FROM task_external_links tel
    WHERE tel.task_id = t.id AND tel.source_id = ${sourceId}::uuid
      AND ${routeMatch} AND ${stateMatch}
  )`
}

export const readLinearBoardProjection = async (
  db: Db,
  boardId: string,
  accessibleProjectIds?: readonly string[],
): Promise<{ aggregate: boolean; where: Prisma.TaskWhereInput } | null> => {
  const projection = await resolveLinearBoardProjection(db, boardId, accessibleProjectIds)
  if (!projection) return null
  const { sourceId, aggregate, routes, states } = projection
  if (routes.length === 0 || states.length === 0) return { aggregate, where: empty }
  const routeClauses: Prisma.TaskWhereInput[] = routes.map((route) => ({
    projectId: route.projectId,
    boardId: route.boardId,
    externalLink: { is: {
      sourceId,
      remoteProjectKnown: true,
      ...(route.externalProjectId ? { remoteProjectId: route.externalProjectId } : { OR: [
        { remoteProjectId: null },
        { remoteProjectId: { notIn: route.otherExternalProjectIds } },
      ] }),
    } },
  }))
  const stateClauses: Prisma.TaskWhereInput[] = states.map((state) => ({
    externalLink: { is: { sourceId, remoteStateId: state.externalStateId } },
    placements: { some: { boardId, columnId: state.columnId, sourceId } },
  }))
  return { aggregate, where: { AND: [{ OR: routeClauses }, { OR: stateClauses }] } }
}
