import type { PreparedBoardSourceAuthority } from './board-source-authority.js'
import { LINEAR_SOURCE_RETRY_LIMIT, LinearSourceContentionError, isLinearSourceReadRetry, waitForLinearSourceRetry }
  from './linear-source-retry.js'
import { createLinearSourceAuthorityReader, assertLinearSourceAuthoritySnapshot }
  from './linear-source-authority-snapshot.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import type { ContainerDescription } from '@nessie/board-sources'
import {
  LinearBoardConfigSchema, parseLinearBoardConfig, type PutLinearBoardConfigBody,
} from '@nessie/schemas'
import { lockTaskRows } from './task-hierarchy.js'
import { canModifyProject } from './resource-authority.js'
import type { ProjectViewer } from './project-structure.js'
import { seedBoardTaskTypes } from './task-types.js'
import { parseStateMapping } from './board-source-apply.js'
import { reconcileLinearBoardColumns } from './linear-board-columns.js'
import { reconcileLinearTaskPlacements, rehomeLinearTask } from './linear-task-route.js'
import { hasUnsettledTicketPublications } from './ticket-publication-route-fence.js'

class SourcePoolChanged extends Error {}

/**
 * Existing connection/source only. The caller verifies the live UOA subject before provider discovery;
 * Fresh authority is prepared outside broad locks, then canonical local/binding checks run under locks.
 */
export const putLinearBoardConfiguration = async (
  prisma: PrismaClient,
  input: { sourceId: string; viewer: ProjectViewer; body: PutLinearBoardConfigBody; description: ContainerDescription;
    refreshAuthority: () => Promise<{ viewer: ProjectViewer; liveUserIds: ReadonlySet<string>;
      originalAuthority?: PreparedBoardSourceAuthority | null }>;
    /** Polling refreshes a captured configuration, never overwrites a newer owner decision or resets its cursor. */
    refreshConfiguration?: import('@nessie/schemas').LinearBoardConfig },
) => {
  const snapshot = async (db: PrismaClient | Prisma.TransactionClient) => db.taskExternalLink.findMany({
    where: { sourceId: input.sourceId, organizationId: input.viewer.organizationId },
    select: { taskId: true, task: { select: { projectId: true, parentTaskId: true } } }, orderBy: { taskId: 'asc' },
  })
  const requested = await input.refreshAuthority()
  const readOwner = createLinearSourceAuthorityReader(prisma, input.sourceId, true,
    { originalAuthority: requested.originalAuthority })
  const startedAt = Date.now()
  for (let attempt = 0; attempt < LINEAR_SOURCE_RETRY_LIMIT; attempt += 1) {
    try {
      const prepared = await readOwner()
      if (!prepared || !requested.liveUserIds.has(input.viewer.userId)
        || requested.viewer.userId !== input.viewer.userId || requested.viewer.teamId !== input.viewer.teamId
        || requested.viewer.organizationId !== input.viewer.organizationId
        || requested.viewer.isOrganizationAdmin !== prepared.viewer.isOrganizationAdmin) {
        throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
      }
      const pool = await snapshot(prisma)
      const ids = new Set(pool.map(row => row.taskId))
      return await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '750ms', true)`
        await lockTaskRows(tx, pool.flatMap(row =>
          [row.taskId, ...(row.task.parentTaskId ? [row.task.parentTaskId] : [])]))
        const source = await tx.boardSource.findFirst({ where: { id: input.sourceId,
          organizationId: input.viewer.organizationId, provider: 'linear' }, include: { connection: true } })
        if (!source) throw new Error('SOURCE_NOT_FOUND')
        if (input.refreshConfiguration
          && JSON.stringify(parseLinearBoardConfig(source.linearBoardConfig))
            !== JSON.stringify(input.refreshConfiguration)) {
          throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
        }
        if (source.connection.ownerUserId !== input.viewer.userId) throw new Error('CONNECTION_NOT_OWNED')
        const previous = parseLinearBoardConfig(source.linearBoardConfig)
        const oldAggregate = previous ? await tx.board.findUnique({ where: { id: previous.aggregateBoardId },
          select: { id: true, projectId: true } }) : null
        const destinations = [input.body.aggregate, input.body.fallback, ...input.body.projectRoutes]
        const projects = [...new Set([source.projectId, ...destinations.map(row => row.projectId),
          ...(previous ? [previous.fallback.projectId, ...previous.projectRoutes.map(row => row.projectId)] : []),
          ...(oldAggregate ? [oldAggregate.projectId] : []),
          ...pool.flatMap(row => row.task.projectId ? [row.task.projectId] : [])])].sort()
        await tx.$queryRaw(Prisma.sql`
          SELECT id FROM projects WHERE id = ANY(${projects}::uuid[]) ORDER BY id FOR UPDATE
        `)
        await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${source.id}::uuid FOR UPDATE NOWAIT`
        const currentSource = await tx.boardSource.findUnique({ where: { id: source.id } })
        if (!currentSource
          || JSON.stringify(currentSource.linearBoardConfig) !== JSON.stringify(source.linearBoardConfig)) {
          throw new SourcePoolChanged()
        }
        const livePool = await snapshot(tx)
        const fingerprint = (rows: typeof pool) => rows.map(row =>
          `${row.taskId}:${row.task.projectId ?? ''}:${row.task.parentTaskId ?? ''}`).join(',')
        if (livePool.some(row => !ids.has(row.taskId)) || fingerprint(livePool) !== fingerprint(pool)) {
          throw new SourcePoolChanged()
        }
        await assertLinearSourceAuthoritySnapshot(tx, currentSource, prepared)
        const { viewer, liveUserIds } = prepared
        if (!liveUserIds.has(input.viewer.userId) || viewer.userId !== input.viewer.userId
          || viewer.teamId !== input.viewer.teamId || viewer.organizationId !== input.viewer.organizationId) {
          throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
        }
        for (const projectId of projects) {
          if (await projectOwningTeamId(tx, projectId) !== input.viewer.teamId
            || !await canModifyProject(tx, viewer, projectId)) throw new Error('LINEAR_DESTINATION_FORBIDDEN')
        }
        if (!input.refreshConfiguration && await hasUnsettledTicketPublications(tx, {
          organizationId: input.viewer.organizationId,
          sourceId: source.id })) throw new Error('LINEAR_PUBLICATION_PENDING')
        const freshProjects = new Map((input.description.projects ?? []).map(row => [row.id, row]))
        const distinct = new Set(input.body.projectRoutes.map(row => row.externalProjectId))
        if (distinct.size !== input.body.projectRoutes.length) throw new Error('LINEAR_ROUTE_INVALID')
        const claimedBoards = new Set<string>()
        const boardFor = async (requested: PutLinearBoardConfigBody['fallback'], retainedBoardId?: string) => {
          const boardId = requested.boardId ?? retainedBoardId
          if (boardId) {
            const board = await tx.board.findFirst({ where: { id: boardId, projectId: requested.projectId,
              organizationId: input.viewer.organizationId, archivedAt: null },
            select: { id: true, managedSourceId: true, isDefault: true } })
            if (!board || board.managedSourceId && board.managedSourceId !== source.id) {
              throw new Error('LINEAR_DESTINATION_CHANGED')
            }
            // Adopting a populated board must not turn native content into an invisible managed pool.
            if (!board.managedSourceId && await tx.task.count({ where: { AND: [
              { OR: [{ boardId: board.id }, ...(board.isDefault
                ? [{ projectId: requested.projectId, boardId: null }] : [])] },
              { OR: [{ externalLink: null }, { externalLink: { sourceId: { not: source.id } } }] },
            ] } })) {
              throw new Error('LINEAR_DESTINATION_HAS_NATIVE_TICKETS')
            }
            if (!board.managedSourceId && board.isDefault) throw new Error('LINEAR_DESTINATION_NATIVE_DEFAULT')
            await tx.board.update({ where: { id: board.id }, data: {
              managedSourceId: source.id, name: requested.name, systemNameKey: null,
            } })
            claimedBoards.add(board.id)
            return board.id
          }
          const position = await tx.board.count({ where: { projectId: requested.projectId } })
          const created = await tx.board.create({ data: { organizationId: input.viewer.organizationId,
            projectId: requested.projectId, name: requested.name, managedSourceId: source.id,
            createdByUserId: input.viewer.userId, position } })
          await seedBoardTaskTypes(tx, created)
          claimedBoards.add(created.id)
          return created.id
        }
        const aggregateBoardId = await boardFor(input.body.aggregate,
          oldAggregate?.projectId === input.body.aggregate.projectId ? oldAggregate.id : undefined)
        const fallback = { projectId: input.body.fallback.projectId,
          boardId: await boardFor(input.body.fallback,
            previous?.fallback.projectId === input.body.fallback.projectId ? previous.fallback.boardId : undefined) }
        const projectRoutes = []
        for (const requested of input.body.projectRoutes) {
          const project = freshProjects.get(requested.externalProjectId)
          const retained = previous?.projectRoutes.find(row => row.externalProjectId === requested.externalProjectId)
          if (!project || project.archived || project.state !== 'started') {
            if (!retained || requested.boardId && requested.boardId !== retained.boardId
              || requested.projectId !== retained.projectId) {
              throw new Error('LINEAR_PROJECT_NOT_ACTIVE')
            }
          }
          projectRoutes.push({ projectId: requested.projectId, boardId: await boardFor(requested,
            retained?.projectId === requested.projectId ? retained.boardId : undefined),
            externalProjectId: requested.externalProjectId,
            externalProjectName: project?.name ?? retained!.externalProjectName,
            archived: !project || project.archived || project.state !== 'started' })
        }
        const config = LinearBoardConfigSchema.parse({ aggregateBoardId, fallback,
          projectIds: input.body.projectIds, projectRoutes })
        await tx.boardSource.update({ where: { id: source.id }, data: { linearBoardConfig: config,
          ...(!input.refreshConfiguration ? { checkpoint: { phase: 'initial' }, nextRunAt: new Date() } : {}) } })
        await reconcileLinearBoardColumns(tx, { ...source, stateMapping: parseStateMapping(source.stateMapping) },
          config, input.description)
        const links = await tx.taskExternalLink.findMany({ where: { sourceId: source.id },
          select: { taskId: true, remoteProjectKnown: true, remoteProjectId: true,
            remoteStateId: true, remoteAssigneeExternalId: true }, orderBy: { taskId: 'asc' } })
        const identities = await tx.boardSourceIdentityLink.findMany({ where: {
          organizationId: source.organizationId, provider: 'linear',
          externalTenantKey: source.connection.externalTenantId,
        }, select: { externalUserId: true, userId: true } })
        const users = new Map(identities.flatMap(row => row.userId && liveUserIds.has(row.userId)
          ? [[row.externalUserId, row.userId] as const] : []))
        for (const link of links) {
          if (!link.remoteProjectKnown) continue // Old mirrors must learn their real project during rescue/backfill.
          await rehomeLinearTask(tx, { ...link, config, sourceId: source.id, organizationId: source.organizationId,
            externalProjectId: link.remoteProjectId,
            providerUserId: link.remoteAssigneeExternalId ? users.get(link.remoteAssigneeExternalId) ?? null : null })
          if (link.remoteStateId) await reconcileLinearTaskPlacements(tx, { ...link, config, sourceId: source.id,
            externalProjectId: link.remoteProjectId, stateId: link.remoteStateId })
        }
        return config
      }, { timeout: 30_000 })
    } catch (error) {
      if (!(error instanceof SourcePoolChanged) && !isLinearSourceReadRetry(error)) throw error
      if (!await waitForLinearSourceRetry(prisma, input.sourceId, error, startedAt)) throw error
    }
  }
  throw new LinearSourceContentionError()
}
