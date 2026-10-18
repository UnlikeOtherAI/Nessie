import { consumeBoardSourceResultAuthority, type BoardSourceResultAuthority } from './board-source-result-authority.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { linearIssueDestination, parseLinearBoardConfig } from '@nessie/schemas'
import type { NormalisedItem } from '@nessie/board-sources'
import type { LinearSourceAuthoritySnapshot } from './linear-source-authority-snapshot.js'
import { LINEAR_SOURCE_RETRY_LIMIT, LinearSourceContentionError, isLinearSourceReadRetry, waitForLinearSourceRetry }
  from './linear-source-retry.js'
import { lockTaskRows } from './task-hierarchy.js'

class SourceItemChanged extends Error {}
const sourceInclude = { board: { select: { archivedAt: true } } } as const
const linkInclude = { task: { include: { board: { select: { archivedAt: true } } } } } as const
export type LockedBoardSource = Prisma.BoardSourceGetPayload<{ include: typeof sourceInclude }>
export type LockedSourceLink = Prisma.TaskExternalLinkGetPayload<{ include: typeof linkInclude }>

/**
 * Same issue advisory lock as removal, then canonical task rows, then sorted projects.
 * A concurrent configuration or ownership change restarts discovery before effects.
 */
export const withLockedInboundItem = async <T>(
  prisma: PrismaClient,
  input: { id: string; organizationId: string; projectId: string; sourceAuthority?: BoardSourceResultAuthority },
  item: NormalisedItem,
  write: (tx: Prisma.TransactionClient, current: LockedBoardSource | null,
    existing: LockedSourceLink | null, authority: LinearSourceAuthoritySnapshot | null) => Promise<T>,
  prepare: () => Promise<LinearSourceAuthoritySnapshot | null>,
): Promise<T> => {
  const startedAt = Date.now()
  for (let attempt = 0; attempt < LINEAR_SOURCE_RETRY_LIMIT; attempt += 1) {
    try {
      const authority = await prepare()
      return await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT set_config('lock_timeout', '750ms', true)`
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.id}), hashtext(${item.externalId}))`
        const source = await tx.boardSource.findFirst({ where: { id: input.id,
          organizationId: input.organizationId, projectId: input.projectId }, include: sourceInclude })
        if (!source) return write(tx, null, null, authority)
        const key = { sourceId_externalId: { sourceId: input.id, externalId: item.externalId } }
        const existing = await tx.taskExternalLink.findUnique({ where: key, include: linkInclude })
        await lockTaskRows(tx, existing ? [existing.taskId,
          ...(existing.task.parentTaskId ? [existing.task.parentTaskId] : [])] : [])
        const locked = await tx.taskExternalLink.findUnique({ where: key, include: linkInclude })
        if (locked?.task.projectId !== existing?.task.projectId
          || locked?.task.parentTaskId !== existing?.task.parentTaskId) throw new SourceItemChanged()
        const config = parseLinearBoardConfig(source.linearBoardConfig)
        if (config && item.externalProjectId === undefined) throw new Error('LINEAR_PROJECT_UNREADABLE')
        const destination = config ? linearIssueDestination(config, item.externalProjectId ?? null) : null
        const aggregate = config ? await tx.board.findUnique({ where: { id: config.aggregateBoardId },
          select: { projectId: true } }) : null
        const projects = [...new Set([source.projectId,
          ...(locked?.task.projectId ? [locked.task.projectId] : []),
          ...(destination ? [destination.projectId] : []), ...(aggregate ? [aggregate.projectId] : [])])].sort()
        await tx.$queryRaw(Prisma.sql`
          SELECT id FROM projects WHERE id = ANY(${projects}::uuid[]) ORDER BY id FOR UPDATE
        `)
        const current = await tx.boardSource.findFirst({ where: { id: input.id,
          organizationId: input.organizationId, projectId: input.projectId }, include: sourceInclude })
        if (current && (JSON.stringify(current.linearBoardConfig) !== JSON.stringify(source.linearBoardConfig)
          || JSON.stringify(current.stateMapping) !== JSON.stringify(source.stateMapping))) {
          throw new SourceItemChanged()
        }
        await consumeBoardSourceResultAuthority(tx, input)
        return write(tx, current, locked, authority)
      }, { timeout: 30_000 })
    } catch (error) {
      if (!(error instanceof SourceItemChanged) && !isLinearSourceReadRetry(error)) throw error
      if (!await waitForLinearSourceRetry(prisma, input.id, error, startedAt)) throw error
    }
  }
  throw new LinearSourceContentionError()
}
