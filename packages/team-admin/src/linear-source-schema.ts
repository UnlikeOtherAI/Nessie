import { Prisma, type PrismaClient } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import { BoardColumnStateBindingsSchema, parseLinearBoardConfig, type PutLinearBoardConfigBody } from '@nessie/schemas'
import { putLinearBoardConfiguration } from './linear-board-configuration.js'
import { linearManagedStateMapping } from './linear-board-columns.js'
import { parseStateMapping } from './board-source-apply.js'
import { readLinearSourceAuthority } from './linear-source-authority.js'

/** Polling reuses the owner's exact route choices; discovery never invents a new owning project. */
export const refreshLinearSourceSchema = async (
  prisma: PrismaClient, sourceId: string, description: ContainerDescription,
): Promise<boolean> => {
  const source = await prisma.boardSource.findUnique({ where: { id: sourceId } })
  const config = parseLinearBoardConfig(source?.linearBoardConfig)
  if (!source || source.provider !== 'linear' || !config) return false
  // Only provider workflow/project facts affect this refresh. Members/fields belong to
  // their own sync paths; unchanged polling must not enumerate or lock mirrored tickets.
  const unchanged = async (db: PrismaClient | Prisma.TransactionClient, current: typeof source) => {
    if (JSON.stringify(parseLinearBoardConfig(current.linearBoardConfig)) !== JSON.stringify(config)) {
      throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
    }
    const mapping = linearManagedStateMapping(description, parseStateMapping(current.stateMapping))
    if (JSON.stringify(mapping) !== JSON.stringify(parseStateMapping(current.stateMapping))) return false
    const projects = new Map((description.projects ?? []).map(row => [row.id, row]))
    if (config.projectRoutes.some(route => {
      const project = projects.get(route.externalProjectId)
      return route.externalProjectName !== (project?.name ?? route.externalProjectName)
        || route.archived !== (!project || project.archived || project.state !== 'started')
    })) return false
    const ids = [...new Set([config.aggregateBoardId, config.fallback.boardId,
      ...config.projectRoutes.map(row => row.boardId)])]
    const boards = await db.board.findMany({ where: { id: { in: ids }, organizationId: current.organizationId,
      managedSourceId: sourceId, archivedAt: null }, include: { columns: { orderBy: [{ position: 'asc' }, { id: 'asc' }] } } })
    if (boards.length !== ids.length) return false
    return boards.every(board => {
      const destination = board.id === config.fallback.boardId ? config.fallback
        : config.projectRoutes.find(route => route.boardId === board.id)
      if (destination && destination.projectId !== board.projectId) return false
      if (board.columns.length < mapping.length) return false
      return mapping.every((state, position) => {
        const column = board.columns[position]
        const bindings = BoardColumnStateBindingsSchema.safeParse(column?.stateBindings)
        return column?.position === position && column.name === state.externalStateName
          && column.category === (state.category === 'archived' ? 'done' : state.category)
          && column.systemNameKey === null && column.sourceStateRetired === (state.retired === true)
          && bindings.success && bindings.data.length === 1
          && bindings.data[0]?.sourceId === sourceId && bindings.data[0]?.externalStateId === state.externalStateId
      }) && board.columns.slice(mapping.length).every((column, index) =>
        column.sourceStateRetired && column.position === mapping.length + index)
    })
  }
  if (await unchanged(prisma, source)) {
    const skipped = await prisma.$transaction(async tx => {
      // Source-only lock: this branch never waits for a task/project lock or writes tickets.
      // A concurrent owner decision is refused; a changed workflow uses the normal lock order.
      await tx.$queryRaw(Prisma.sql`SELECT id FROM board_sources WHERE id = ${sourceId}::uuid FOR NO KEY UPDATE`)
      const current = await tx.boardSource.findUniqueOrThrow({ where: { id: sourceId } })
      if (current.connectionId !== source.connectionId || current.projectId !== source.projectId
        || current.organizationId !== source.organizationId) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
      if (!await unchanged(tx, current)) return false
      await readLinearSourceAuthority(prisma, sourceId)
      return true
    }, { timeout: 30_000 })
    if (skipped) return true
  }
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
