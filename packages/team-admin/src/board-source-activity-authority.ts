import { consumeBoardSourceResultAuthority } from './board-source-result-authority.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { LINEAR_SOURCE_RETRY_LIMIT, LinearSourceContentionError, isLinearSourceReadRetry, waitForLinearSourceRetry }
  from './linear-source-retry.js'
import { linearIssueRouteMatches, parseLinearBoardConfig } from '@nessie/schemas'
import { lockTaskRows } from './task-hierarchy.js'
import { createLinearSourceAuthorityReader, assertLinearSourceAuthoritySnapshot,
  type LinearSourceAuthoritySnapshot } from './linear-source-authority-snapshot.js'
import { canModifyProject } from './resource-authority.js'
import type { ActivitySourceContext } from './board-source-apply-activity.js'

/** Local activity follows the current canonical task, never the source anchor or an All placement. */
export const withSourceActivityTask = async <T>(
  prisma: PrismaClient, source: Pick<ActivitySourceContext, 'id' | 'sourceAuthority'>, taskId: string,
  apply: (tx: Prisma.TransactionClient, scope: { organizationId: string; projectId: string | null },
    liveUserIds: Set<string> | null) => Promise<T>,
  readAuthority?: () => Promise<LinearSourceAuthoritySnapshot | null>,
): Promise<T | undefined> => {
  const reader = readAuthority ?? createLinearSourceAuthorityReader(prisma, source.id, false,
    { originalAuthority: source.sourceAuthority })
  const startedAt = Date.now()
  for (let attempt = 0; attempt < LINEAR_SOURCE_RETRY_LIMIT; attempt += 1) {
    try {
      const authority = await reader()
      return await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '750ms', true)`
        await lockTaskRows(tx, [taskId])
        const task = await tx.task.findUnique({ where: { id: taskId },
          select: { organizationId: true, projectId: true } })
        if (!task) return undefined
        if (task.projectId) await tx.$queryRaw`SELECT id FROM projects WHERE id = ${task.projectId}::uuid FOR UPDATE`
        await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${source.id}::uuid FOR UPDATE NOWAIT`
        const link = await tx.taskExternalLink.findFirst({ where: { taskId, sourceId: source.id }, include: {
          source: { include: { board: { select: { archivedAt: true } } } },
          task: { include: { board: { select: { archivedAt: true } } } },
        } })
        if (!link || link.source.healthState === 'paused' || link.source.board?.archivedAt
          || link.task.board?.archivedAt) return undefined
        const config = parseLinearBoardConfig(link.source.linearBoardConfig)
        let liveUserIds: Set<string> | null = null
        if (config) {
          if (!link.remoteProjectKnown || !linearIssueRouteMatches({ config,
            externalProjectId: link.remoteProjectId, projectId: link.task.projectId, boardId: link.task.boardId })) {
            return undefined
          }
          if (!authority) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
          await assertLinearSourceAuthoritySnapshot(tx, link.source, authority)
          if (!link.task.projectId || !await canModifyProject(tx, authority.viewer, link.task.projectId)) {
            throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
          }
          liveUserIds = authority.liveUserIds
        }
        await consumeBoardSourceResultAuthority(tx, source)
        return apply(tx, task, liveUserIds)
      }, { timeout: 30_000 })
    } catch (cause) {
      if (!isLinearSourceReadRetry(cause)) throw cause
      if (!await waitForLinearSourceRetry(prisma, source.id, cause, startedAt)) throw cause
    }
  }
  throw new LinearSourceContentionError()
}
