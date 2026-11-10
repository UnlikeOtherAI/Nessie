import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { RemoveBoardBodySchema, type RemoveBoardBody } from '@nessie/schemas'

import { boardTaskPoolWhere } from './board-placement.js'
import type { BoardMutationError } from './board-structure.js'
import { endStandingPoliciesForScopeInTransaction } from './standing-policy-fences.js'
import { pauseInternalEventTriggersForScope } from './internal-event-scope.js'
import { rehomeBoardLabels } from './task-labels.js'
import { rehomeBoardTaskTypes } from './task-type-rehome.js'

/**
 * A board's removal is an explicit disposition of its entire owned pool,
 * including filtered-out and archived tickets. No foreign-key fallback decides
 * where work goes. The project lock also fences board-unaware task writers.
 */
export const removeBoard = async (
  prisma: PrismaClient,
  projectId: string,
  boardId: string,
  input: RemoveBoardBody,
  actorUserId?: string,
): Promise<{ ok: true } | BoardMutationError> => {
  const parsed = RemoveBoardBodySchema.safeParse(input)
  if (!parsed.success) return { error: 'BOARD_TARGET_INVALID' }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE
    `)
    const board = await tx.board.findFirst({ where: { id: boardId, projectId } })
    if (!board) return { error: 'BOARD_NOT_FOUND' }
    if (board.archivedAt && input.action === 'archive') return { error: 'BOARD_ARCHIVED' }

    const remaining = await tx.board.findMany({
      where: { projectId, archivedAt: null, id: { not: boardId } },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
    })
    if (!board.archivedAt && remaining.length === 0) return { error: 'BOARD_LAST' }
    const target = input.action === 'move'
      ? remaining.find((candidate) => candidate.id === input.targetBoardId)
      : null
    if (input.action === 'move' && (!target || target.managedSourceId)) return { error: 'BOARD_TARGET_INVALID' }
    const replacementId = input.newDefaultBoardId ?? target?.id
    if (board.isDefault && !remaining.some((candidate) => candidate.id === replacementId)) {
      return { error: 'BOARD_DEFAULT_REPLACEMENT_REQUIRED' }
    }

    if (board.isDefault && remaining.find(candidate => candidate.id === replacementId)?.managedSourceId) {
      return { error: 'BOARD_TARGET_INVALID' }
    }

    // Lock the sources before changing tasks: an inbound apply takes the same
    // project lock, then reads this ownership again inside its transaction.
    const lockedSources = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM board_sources WHERE board_id = ${boardId}::uuid FOR UPDATE
    `)
    if (input.action !== 'move') for (const source of lockedSources) {
      await pauseInternalEventTriggersForScope(tx, { kind: 'board_source', ref: source.id,
        reason: 'internal_event_scope_gone', message: 'The board used for GitHub issue triage was archived or removed.' })
    }
    const pool = { projectId, ...boardTaskPoolWhere(board) }
    const ticketCount = await tx.task.count({ where: pool })
    await endStandingPoliciesForScopeInTransaction(tx, {
      actor: { userId: actorUserId ?? null }, boardId,
    })
    // A scoped trigger must not become project-wide through ON DELETE SET NULL.
    await tx.agentTrigger.updateMany({
      where: { scopeBoardId: boardId },
      data: { enabled: false },
    })
    if (board.archivedAt) {
      // Permit the explicit removal of an archived snapshot inside this locked
      // transaction. No reader sees it temporarily active.
      await tx.board.update({ where: { id: boardId }, data: { archivedAt: null } })
    }

    if (input.action === 'archive') {
      await tx.task.updateMany({ where: pool, data: { boardId } })
      await tx.boardSource.updateMany({
        where: { boardId },
        data: { healthState: 'paused', writeMode: 'read_only', nextRunAt: null, claimedAt: null },
      })
      await tx.board.update({
        where: { id: boardId }, data: { archivedAt: new Date(), isDefault: false },
      })
    } else if (target) {
      // The whole pool moves, so its vocabulary moves with it: labels by name,
      // types by name and role, each onto the target's equivalent when it has
      // one and across as the same row when it does not.
      await rehomeBoardLabels(tx, board, target)
      await rehomeBoardTaskTypes(tx, board, target)
      // Every epic moves with its tickets, so every tree arrives whole. A link
      // pointing outside the pool — a stale one from before epics — is
      // dropped, before an archived board's tickets can be edited again.
      await tx.task.updateMany({
        where: { AND: [pool, { parentTaskId: { not: null } }, { parentTask: { isNot: pool } }] },
        data: { parentTaskId: null },
      })
      await tx.taskBoardPlacement.deleteMany({ where: { task: pool } })
      await tx.task.updateMany({ where: pool, data: { boardId: target.id } })
      await tx.boardSource.updateMany({
        where: { boardId }, data: { boardId: target.id },
      })
      await tx.board.delete({ where: { id: boardId } })
    } else {
      // Delete local copies only. Removing the source prevents later polling or
      // a queued webhook from recreating those copies; no adapter write occurs.
      await tx.task.deleteMany({ where: pool })
      await tx.boardSource.deleteMany({ where: { boardId } })
      await tx.board.delete({ where: { id: boardId } })
    }
    if (board.isDefault && replacementId) {
      await tx.board.update({ where: { id: replacementId }, data: { isDefault: true } })
    }
    await writeAuditEntryInTransaction(tx, {
      organizationId: board.organizationId, projectId,
      actorType: actorUserId ? 'user' : 'system', actorId: actorUserId ?? 'board-lifecycle',
      action: `board.${input.action}`, resourceType: 'board', resourceId: boardId,
      outcome: 'success', requestId: randomUUID(),
      metadata: { ticketCount, targetBoardId: target?.id ?? null },
    })
    return { ok: true }
  }, { timeout: 30_000 })
}
