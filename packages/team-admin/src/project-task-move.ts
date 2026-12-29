import { guardWorkflowMove, type WorkflowMovePolicy } from './workflow-done.js'
import { privateTicketOwnerGrantForActor } from '@nessie/runtime'
import type { TicketWorkMergeEvidence } from '@nessie/executor-manage'
import { resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import type { Prisma, PrismaClient, TaskStatus } from '@prisma/client'
import {
  BoardColumnStateBindingsSchema,
  CATEGORY_TO_STATUS,
  type BoardColumnStateBinding,
  statusToCategory,
  compareEpicChildren,
  type TaskEventOrigin,
  type AuthorizedActionContext,
  parseLinearBoardConfig,
} from '@nessie/schemas'

import type { BoardSourceWriteBack, BoardSourceWriteBackError } from './board-source-writeback.js'

import { boardTaskPoolWhere, lockTaskHomeBoard, resolveBoardPlacement, resolveTaskHomeBoard, writeBoardColumnOrder } from './board-placement.js'
import { withLockedBoardTaskPool, type BoardOrderChanged } from './board-order-transaction.js'
import { mapProjectTask, projectTaskInclude, type ProjectTaskRecord } from './project-task-records.js'
import { isLiveCompletionDenied, type LiveVerificationTransport } from './ticket-live-verification-state.js'
import { isProjectTaskTransitionValid, requiresTicketDelivery } from './project-task-status.js'
import { rehomeTaskLabels } from './task-labels.js'
import { rehomeTaskType } from './task-type-rehome.js'
import { catchTaskHierarchyRefusal, detachForBoardMove, type TaskHierarchyError } from './task-hierarchy.js'
import { taskEventAuthorship } from './task-access.js'
import { recordColumnEntered, resolveHomeColumnId } from './task-column-events.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { recordPickupAssignment, resolvePickupAssignment } from './ticket-work-pickup.js'

export type ProjectTaskMoveError =
  | { error: 'NOT_FOUND' | 'COLUMN_NOT_FOUND' | 'INVALID_TRANSITION' | 'LIVE_VERIFICATION_REQUIRED'; from?: TaskStatus }
  | TaskHierarchyError
  | BoardOrderChanged
  | BoardSourceWriteBackError

/**
 * The moved ticket, and the epic it left when the move took it to another
 * board — an epic and its tickets share one — so a tool can say so.
 */
export type ProjectTaskMoveResult = ProjectTaskRecord & { leftEpicId: string | null }

/**
 * Give every task currently rendered in this column on this board an explicit
 * placement, in the order the person saw, then slot the moved task in at
 * `index`.
 *
 * Materialising the whole column matters: before the drag, most rows have no
 * placement and are ordered by `updatedAt desc`. Writing only the moved row's
 * position would leave the rest implicitly ordered, so the next task anyone
 * touched would reshuffle the column under them. After one drag the column's
 * order on this board is fully explicit and stable.
 */
const reindexBoardColumn = async (
  tx: Prisma.TransactionClient,
  board: {
    id: string
    isDefault: boolean
    columns: { id: string; category: string; position: number }[]
  },
  column: { id: string; category: string },
  movedTaskId: string,
  projectId: string,
  index: number,
): Promise<void> => {
  // Only the board's own tasks: a board owns its cards, so a sibling board's
  // work must not take up positions in this column's order.
  const candidates = await tx.task.findMany({
    where: { projectId, archivedAt: null, ...boardTaskPoolWhere(board) },
    select: { id: true, status: true, archivedAt: true, updatedAt: true, parentTaskId: true, parentPosition: true,
      type: { select: { role: true } } },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  })
  const pins = await tx.taskBoardPlacement.findMany({
    where: { boardId: board.id },
    select: { taskId: true, columnId: true, position: true },
  })
  const pinByTask = new Map(pins.map((pin) => [pin.taskId, pin]))

  const inColumn = candidates.filter((task) => {
    if (task.id === movedTaskId) return false
    const placement = resolveBoardPlacement(task, board.columns, pinByTask.get(task.id))
    return placement?.columnId === column.id
  })
  // Placed rows keep their order; unplaced rows follow in `updatedAt desc` —
  // exactly what `orderForRender` renders, so the write matches what was seen.
  const positioned = inColumn
    .filter((task) => pinByTask.get(task.id)?.columnId === column.id)
    .sort(
      (a, b) =>
        (pinByTask.get(a.id)?.position ?? 0) - (pinByTask.get(b.id)?.position ?? 0),
    )
  const rest = inColumn.filter((task) => pinByTask.get(task.id)?.columnId !== column.id)
  const ordered = [...positioned, ...rest].map((task) => task.id)
  ordered.splice(Math.min(Math.max(index, 0), ordered.length), 0, movedTaskId)

  // Keep each projection contiguous, anchored by its earliest placement.
  // The requested index names the old render order, so insert before grouping.
  const byId = new Map(candidates.map((task) => [task.id, task]))
  const populated = new Set(candidates.filter((task) => task.parentTaskId).map((task) => task.parentTaskId))
  const blocks = new Map<string, typeof candidates>()
  for (const id of ordered) {
    const task = byId.get(id)
    if (!task || (task.type?.role === 'epic' && populated.has(task.id))) continue
    const key = task.parentTaskId ?? task.id
    blocks.set(key, [...(blocks.get(key) ?? []), task])
  }
  const normalized = [...blocks.values()].flatMap((block) =>
    (block[0]?.parentTaskId ? block.sort(compareEpicChildren) : block).map((task) => task.id))
  await writeBoardColumnOrder(tx, board.id, column.id, normalized)
}

/** The shared operation behind a board drag and a personal-assistant move. */
export const moveProjectTaskToColumn = async (
  prisma: PrismaClient,
  input: {
    taskId: string
    organizationId: string
    columnId: string
    workflowMove?: WorkflowMovePolicy
    /**
     * The person moving it, or null for an agent with no person behind it
     * (a `ticket.work` run), which then names itself with `agentId` and
     * `unattended`.
     */
    actorId: string | null
    position?: number
    /** Set when an agent moves the ticket; see `TaskActor`. */
    agentId?: string | null
    unattended?: boolean
    /** The authenticated door, stamped by the caller's auth layer; absent ⇒ `system`. */
    origin?: TaskEventOrigin
    actorContext?: AuthorizedActionContext
    liveVerificationTransport?: LiveVerificationTransport
  },
  /**
   * Injected by the API and the worker alike. Absent means "no source can be
   * involved". A source-owned transition requires its provider connection.
   */
  writeBack?: BoardSourceWriteBack,
  mergedWork?: {
    workId: string
    evidence: TicketWorkMergeEvidence
    beforeMove: (tx: Prisma.TransactionClient) => Promise<boolean>
    afterMove: (tx: Prisma.TransactionClient) => Promise<void>
  },
): Promise<ProjectTaskMoveResult | ProjectTaskMoveError> => {
  const existing = await prisma.task.findFirst({
    where: { id: input.taskId, organizationId: input.organizationId },
    select: {
      id: true,
      boardId: true,
      status: true,
      projectId: true,
      archivedAt: true,
      externalLink: { select: { source: { select: { linearBoardConfig: true } } } },
    },
  })
  if (!existing) return { error: 'NOT_FOUND' }
  if (!existing.projectId) return { error: 'COLUMN_NOT_FOUND' }
  if (mergedWork && (existing.externalLink || existing.archivedAt || existing.status === 'done')) {
    return { error: 'INVALID_TRANSITION', from: existing.status }
  }

  // Managed All may display a different canonical project. Native moves below
  // still require the task's own project; no column move changes ownership.
  const column = await prisma.boardColumn.findFirst({
    where: { id: input.columnId, organizationId: input.organizationId },
    select: {
      id: true,
      category: true,
      stateBindings: true,
      board: {
        select: {
          id: true,
          projectId: true,
          organizationId: true,
          isDefault: true,
          managedSourceId: true,
          columns: { select: { id: true, category: true, position: true } },
        },
      },
    },
  })
  if (!column) return { error: 'COLUMN_NOT_FOUND' }

  if (input.actorId === null && input.agentId) {
    const agent = await prisma.agent.findUnique({ where: { id: input.agentId }, select: { visibility: true } })
    if (agent?.visibility === 'private') {
      if (input.origin?.kind !== 'agent') return { error: 'NOT_FOUND' }
      const run = await prisma.run.findUnique({ where: { id: input.origin.runId },
        select: { threadId: true, ticketWorkId: true } })
      const authority = run?.ticketWorkId && await resolvePrivateTicketWorkAuthority(prisma, {
        organizationId: input.organizationId, agentId: input.agentId, runId: input.origin.runId,
        threadId: run.threadId, ticketWorkId: run.ticketWorkId, taskId: input.taskId, mode: 'mutate',
      }, { ownerGrant: input.actorContext ? privateTicketOwnerGrantForActor(input.actorContext) : undefined })
      if (!authority) return { error: 'NOT_FOUND' }
      if (column.board.id !== authority.boardId) return { error: 'COLUMN_NOT_FOUND' }
    }
  }

  const target = CATEGORY_TO_STATUS[column.category]
  if (target === 'done' && await isLiveCompletionDenied(prisma, existing.id,
    existing.externalLink ? { transport: input.liveVerificationTransport } : undefined)) {
    return { error: 'LIVE_VERIFICATION_REQUIRED' }
  }
  if (parseLinearBoardConfig(existing.externalLink?.source.linearBoardConfig)) {
    return writeBack?.moveToManagedColumn ? writeBack.moveToManagedColumn(input)
      : { error: 'SOURCE_UNAVAILABLE', detail: 'Reconnect the saved source before moving this managed ticket.' }
  }
  if (column.board.managedSourceId) return { error: 'COLUMN_NOT_FOUND' }
  if (column.board.projectId !== existing.projectId) return { error: 'COLUMN_NOT_FOUND' }

  const needsTransition = existing.status !== target
  if (needsTransition && !isProjectTaskTransitionValid(existing.status, target)) {
    return { error: 'INVALID_TRANSITION', from: existing.status }
  }
  // An epic and its tickets share a board (H4): one still holding tickets
  // stays on its board. Refused before any provider write; the move asks
  // again under its locks, where a child is also taken out of its epic.
  if ((await resolveTaskHomeBoard(prisma, existing))?.id !== column.board.id) {
    const held = await prisma.task.count({ where: { parentTaskId: existing.id } })
    if (held > 0) return { error: 'EPIC_HAS_CHILDREN', field: 'columnId', count: held }
  }
  // The vendor is asked first, and only a success reaches the database — so a
  // refused Jira transition snaps the drag back with a reason rather than
  // leaving the board disagreeing with the ticket.
  let reconcileAcceptedWrite = false
  let confirmation: { id: string; inboundFingerprint: string } | undefined
  let confirmedStatus: TaskStatus | undefined
  if (existing.externalLink && needsTransition && !writeBack) {
    return { error: 'SOURCE_UNAVAILABLE', detail: 'The provider connection is unavailable.' }
  }
  if (writeBack && needsTransition) {
    const bindings = parseStateBindings(column.stateBindings)
    const outcome = await writeBack.apply({
      taskId: existing.id,
      change: {},
      category: statusToCategory(target) ?? undefined,
      boundStateId: bindings[0]?.externalStateId ?? null,
    })
    if (!outcome && existing.externalLink) {
      return { error: 'SOURCE_UNAVAILABLE', detail: 'This ticket is no longer linked to its source.' }
    }
    if (outcome && 'error' in outcome) return outcome
    if (outcome?.projection) {
      if (statusToCategory(outcome.projection.status) !== column.category) {
        return { error: 'SOURCE_REJECTED', code: 'PROVIDER_STATE_DIFFERENT',
          detail: 'The provider placed the ticket in a different column. Refresh the board.' }
      }
      confirmedStatus = outcome.projection.status
      confirmation = outcome.projection.link
    }
    reconcileAcceptedWrite = outcome?.ok === true
  }

  const mover = input.actorId
    ? { assigneeUserId: input.actorId, assigneeAgentId: null }
    : input.agentId ? { assigneeUserId: null, assigneeAgentId: input.agentId } : null

  const authorship = { ...taskEventAuthorship({ ...input, userId: input.actorId }),
    ...(input.workflowMove ? { workflowInitiated: true } : {}) }
  const scope = { organizationId: input.organizationId, projectId: existing.projectId }

  const moved = await catchTaskHierarchyRefusal(() => withLockedBoardTaskPool(prisma, {
    ...scope, taskId: existing.id, boardId: column.board.id, reconcileAcceptedWrite,
  }, async (tx) => {
    // A column names its board, and a board owns its tasks — so dropping a
    // card on another board's column *is* how work changes boards. The board
    // tab only ever offers its own columns, but the personal assistant's
    // `ticket_move` takes any `columnId` from `ticket_board_read`, and that is
    // the move. A default-board task that is still implicit (`null`) moving
    // between its own board's columns is not a board change: writing the id
    // makes the row say what it already meant, and nothing that belongs to the
    // board moves with it. So a board change is decided on the resolved home
    // board, under the ticket's row lock, never on the raw ids — which differ
    // for exactly that ticket.
    const destination = await tx.board.findUnique({ where: { id: column.board.id },
      select: { managedSourceId: true } })
    if (!destination || destination.managedSourceId) return { error: 'COLUMN_NOT_FOUND' as const }
    const leaving = await lockTaskHomeBoard(tx, existing.id)
    const current = await tx.task.findUnique({ where: { id: existing.id },
      select: { assigneeUserId: true, assigneeAgentId: true, status: true, archivedAt: true } })
    if (!current || current.status !== (confirmedStatus ?? existing.status)) return null
    const changesBoard = leaving.home?.id !== column.board.id
    if (target === 'done' && await isLiveCompletionDenied(tx, existing.id,
      { transport: input.liveVerificationTransport })) {
      return { error: 'LIVE_VERIFICATION_REQUIRED' as const }
    }
    if (!mergedWork && !existing.externalLink && target === 'done' && await requiresTicketDelivery(tx, existing.id, input.origin)) return null
    if (mergedWork && (changesBoard || column.category !== 'done' || !await mergedWork.beforeMove(tx))) return null
    const override = input.workflowMove && await guardWorkflowMove(tx, {
      ...input, projectId: scope.projectId, homeBoardId: leaving.home?.id,
      category: column.category, policy: input.workflowMove,
    })
    if (override) await recordTaskEvent(tx, { taskId: existing.id, eventType: 'comment_added',
      payload: { ...authorship, commentId: override.id }, scope })
    const materializesBoard = leaving.boardId !== column.board.id
    // Nothing of the tree leaves with it: an epic holding tickets is refused,
    // a child leaves its epic (`parent_changed`, `moved_board`).
    const detached = changesBoard
      ? await detachForBoardMove(tx, {
          taskId: existing.id, projectId: existing.projectId as string, scope, authorship,
        })
      : { leftEpicId: null }
    // Where the ticket rendered before the move — on its home board, which is
    // the board it leaves when the drop is onto another board's column.
    const fromColumnId = await resolveHomeColumnId(tx, { ...existing, ...current, boardId: leaving.boardId })
    const boardData = materializesBoard ? { boardId: column.board.id } : {}
    if (needsTransition) {
      const { count } = await tx.task.updateMany({
        where: { id: existing.id, organizationId: input.organizationId,
          status: confirmedStatus ?? existing.status, externalLink: confirmation },
        data: { status: confirmedStatus ?? target as TaskStatus, ...boardData },
      })
      if (count === 0 && override) throw new Error('Workflow move lost its ticket lock')
      if (count === 0) return null
      await recordTaskEvent(tx, {
        taskId: existing.id,
        eventType: 'status_changed',
        payload: {
          ...authorship,
          from: existing.status,
          to: confirmedStatus ?? target,
          boardId: column.board.id,
          columnId: column.id,
        },
        scope,
      })
    } else if (materializesBoard) {
      await tx.task.update({ where: { id: existing.id }, data: boardData })
    }
    await tx.taskBoardPlacement.upsert({
      where: { taskId_boardId: { taskId: existing.id, boardId: column.board.id } },
      create: {
        taskId: existing.id,
        boardId: column.board.id,
        columnId: column.id,
        position: input.position ?? 0,
      },
      update: { columnId: column.id, position: input.position ?? 0 },
    })
    // The status changed, so a pin on any *other* board that pointed at a
    // column of the old category is now stale. `resolveBoardPlacement` would
    // ignore it, but data the board itself wrote should not be left wrong.
    if (needsTransition) await dropStalePlacements(tx, existing.id, column.board.id)
    // Left a board: every pin it kept there is about a board that no longer
    // holds this task, and no read would ever consult one again.
    if (materializesBoard) {
      await tx.taskBoardPlacement.deleteMany({
        where: { taskId: existing.id, NOT: { boardId: column.board.id } },
      })
    }
    if (changesBoard) {
      // A ticket's labels and type are its board's, so they follow it: each
      // label by name, the type by name and role, created when missing.
      await rehomeTaskLabels(tx, { id: existing.id }, column.board, authorship.by)
      await rehomeTaskType(tx, { id: existing.id }, column.board, authorship)
    }

    // Evaluate the same destination type the dispatcher will read after commit.
    const unassigned = !current.assigneeUserId && !current.assigneeAgentId
    const pickupAssignment = unassigned ? await resolvePickupAssignment(tx, {
      ...scope, taskId: existing.id, boardId: column.board.id, toColumnId: column.id,
      fromColumnId, actorId: input.actorId, actorContext: input.actorContext, origin: input.origin,
    }) : null
    const autoAssignee = pickupAssignment
      ? { assigneeUserId: null, assigneeAgentId: pickupAssignment.agentId }
      : !existing.externalLink && unassigned && target === 'in_progress' ? mover : null
    if (autoAssignee) await tx.task.update({ where: { id: existing.id }, data: autoAssignee })
    if (pickupAssignment) {
      await recordPickupAssignment(tx, { taskId: existing.id, scope, pickup: pickupAssignment })
    } else if (autoAssignee) {
      await recordTaskEvent(tx, {
        taskId: existing.id,
        eventType: 'assigned',
        payload: { ...authorship, ...autoAssignee, reason: 'moved_to_in_progress' },
        scope,
      })
    }

    // The public move contract treats an omitted position as append.  A raw
    // upsert at position 0 would instead pin it to the top (and tie existing
    // position-0 cards), so use the same materialised ordering path as a drag.
    // `reindexBoardColumn` clamps an index past the end to the current length.
    await reindexBoardColumn(
      tx,
      column.board,
      column,
      existing.id,
      existing.projectId as string,
      input.position ?? Number.MAX_SAFE_INTEGER,
    )
    // Every column change, a same-category one included: that move changes no
    // status, so nothing else records that the ticket entered this column.
    await recordColumnEntered(tx, {
      taskId: existing.id,
      scope,
      fromColumnId,
      toColumnId: column.id,
      authorship,
      ...(mergedWork ? { mergedWork: { workId: mergedWork.workId, evidence: mergedWork.evidence } } : {}),
    })
    if (mergedWork) await mergedWork.afterMove(tx)
    await input.workflowMove?.afterMove?.(tx)
    const finalStatus = confirmedStatus ?? target
    if (needsTransition && (finalStatus === 'done' || finalStatus === 'cancelled')) {
      const dependents = await tx.taskDependency.findMany({
        where: {
          dependsOnTaskId: existing.id,
          task: {
            organizationId: input.organizationId,
            archivedAt: null,
            agentWork: { some: { status: { in: ['active', 'queued', 'waiting_machine'] } } },
            dependencies: { none: { dependsOn: { archivedAt: null, status: { notIn: ['done', 'cancelled'] } } } },
          },
        },
        select: { task: { select: { id: true, projectId: true } } },
        take: 25,
      })
      for (const dep of dependents) {
        if (!dep.task.projectId) continue
        await recordTaskEvent(tx, {
          taskId: dep.task.id,
          eventType: 'dependency_unblocked',
          payload: { ...authorship, unblockedByTaskId: existing.id },
          scope: { organizationId: input.organizationId, projectId: dep.task.projectId },
        })
      }
    }
    const row = await tx.task.findFirst({ where: { id: existing.id }, include: projectTaskInclude })
    return row ? { row, leftEpicId: detached.leftEpicId } : null
  }))
  if (moved && 'error' in moved && moved.error) return moved
  if (!moved) return { error: 'INVALID_TRANSITION', from: existing.status }
  return { ...mapProjectTask(moved.row), leftEpicId: moved.leftEpicId }
}

/**
 * Delete placements whose column no longer matches the task's status. Called
 * after any status change the board did not itself make on that board.
 */
export const dropStalePlacements = async (
  tx: Prisma.TransactionClient,
  taskId: string,
  exceptBoardId?: string,
): Promise<void> => {
  const task = await tx.task.findUnique({
    where: { id: taskId },
    select: { status: true },
  })
  if (!task) return
  const category = statusToCategory(task.status)
  await tx.taskBoardPlacement.deleteMany({
    where: {
      taskId,
      ...(exceptBoardId ? { NOT: { boardId: exceptBoardId } } : {}),
      ...(category
        ? { column: { category: { not: category } } }
        : {}),
    },
  })
}

/**
 * The external states a column binds. A bound column places items in those
 * states and writes back the first one, which is what lets "Code review" and
 * "QA" be two Review columns that mean different things upstream.
 */
export const parseStateBindings = (value: unknown): BoardColumnStateBinding[] => {
  const parsed = BoardColumnStateBindingsSchema.safeParse(value)
  return parsed.success ? parsed.data : []
}
