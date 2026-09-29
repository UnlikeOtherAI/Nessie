import type { Prisma } from '@prisma/client'
import { normalizeLabelName, type TaskEventOrigin, type TaskTypeRole, type TaskTypeSystemKey } from '@nessie/schemas'

import type { BoardRef } from './task-labels.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { nextTaskTypePosition, TASK_TYPE_ORDER } from './task-types.js'

/**
 * Types follow tickets across boards, the way labels do
 * (docs/standards/ticket-types-and-epics.md → "Moving and removal").
 *
 * A type's equivalent on another board is the type with the **same
 * normalised name and the same role**. Matching the role as well as the name
 * is what keeps an epic an epic: a board may call a standard type "Epic", and
 * a moved epic must not become one of those. When the name is held there by a
 * type of the other role, the incoming type takes `"<name> (<source board>)"`
 * — and a later ticket of the same type finds that one by the same rule.
 */

type MovableTaskType = {
  name: string
  systemNameKey: TaskTypeSystemKey | null
  role: TaskTypeRole
  color: string
  icon: string
}

const movableSelect = {
  name: true,
  systemNameKey: true,
  role: true,
  color: true,
  icon: true,
} satisfies Prisma.TaskTypeSelect

const suffixedName = (name: string, sourceBoardName: string, attempt: number): string =>
  attempt === 1 ? `${name} (${sourceBoardName})` : `${name} (${sourceBoardName} ${attempt})`

/**
 * The destination's type that stands for `type`, or the name a new one there
 * takes: the same name when it is free, else the first suffixed name that is
 * free or already held by a type of the same role.
 */
const resolveOnBoard = async (
  tx: Prisma.TransactionClient,
  boardId: string,
  type: MovableTaskType,
  sourceBoardName: string,
): Promise<{ existing: string } | { free: string }> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const name = attempt === 0 ? type.name : suffixedName(type.name, sourceBoardName, attempt)
    const found = await tx.taskType.findUnique({
      where: { boardId_normalizedName: { boardId, normalizedName: normalizeLabelName(name) } },
      select: { id: true, role: true },
    })
    if (!found) return { free: name }
    if (found.role === type.role) return { existing: found.id }
  }
  throw new Error(`no name is free on board ${boardId} for type "${type.name}"`)
}

/**
 * A built-in name travels as the built-in: a moved "Bug" landing where there
 * is no Bug is still translated for each viewer. A suffixed name is a new
 * word, and would lose its suffix if it were translated.
 */
const keyFor = (type: MovableTaskType, name: string): TaskTypeSystemKey | null =>
  name === type.name ? type.systemNameKey : null

/**
 * Find, or create, the type on `board` that stands for `type` — same
 * normalised name and role, or the suffixed name on a role clash. Created
 * with the same name, colour, icon, role and key, after the board's own.
 */
export const findOrCreateTaskTypeOnBoard = async (
  tx: Prisma.TransactionClient,
  board: BoardRef,
  type: MovableTaskType,
  sourceBoardName: string,
): Promise<{ id: string }> => {
  for (let tries = 0; tries < 2; tries += 1) {
    const resolved = await resolveOnBoard(tx, board.id, type, sourceBoardName)
    if ('existing' in resolved) return { id: resolved.existing }
    // ON CONFLICT DO NOTHING, so a concurrent writer of the same name cannot
    // abort the caller's transaction; the next pass reads the winner.
    await tx.taskType.createMany({
      data: [{
        organizationId: board.organizationId,
        projectId: board.projectId,
        boardId: board.id,
        name: resolved.free,
        normalizedName: normalizeLabelName(resolved.free),
        systemNameKey: keyFor(type, resolved.free),
        role: type.role,
        color: type.color,
        icon: type.icon,
        position: await nextTaskTypePosition(tx, board.id),
      }],
      skipDuplicates: true,
    })
  }
  const settled = await resolveOnBoard(tx, board.id, type, sourceBoardName)
  if ('existing' in settled) return { id: settled.existing }
  throw new Error(`type "${type.name}" could not be placed on board ${board.id}`)
}

/**
 * Re-point a ticket that just changed board to its type's equivalent on the
 * new one, creating it when missing, and write one `type_rehomed` event. Runs
 * inside the move's transaction, after the ticket row names its new board
 * (so under the row lock the move already holds). A ticket with no type, or
 * whose type is already the board's, is left alone.
 */
export const rehomeTaskType = async (
  tx: Prisma.TransactionClient,
  task: { id: string },
  board: BoardRef,
  authorship: { by?: string | null; origin: TaskEventOrigin },
): Promise<void> => {
  const row = await tx.task.findUnique({
    where: { id: task.id },
    select: { type: { select: { id: true, boardId: true, board: { select: { name: true } }, ...movableSelect } } },
  })
  const type = row?.type
  if (!type || type.boardId === board.id) return
  const target = await findOrCreateTaskTypeOnBoard(tx, board, type, type.board.name)
  await tx.task.update({ where: { id: task.id }, data: { typeId: target.id } })
  await recordTaskEvent(tx, {
    taskId: task.id,
    eventType: 'type_rehomed',
    payload: {
      ...(authorship.by ? { by: authorship.by } : {}),
      origin: authorship.origin,
      fromBoardId: type.boardId,
      toBoardId: board.id,
      from: type.id,
      to: target.id,
    },
  })
}

/**
 * Removal's `move`: every type of `from` gets its equivalent on `to` by the
 * same name-and-role rule and its tickets are re-pointed; a type `to` has no
 * equivalent for moves across as the same row (its id survives), renamed with
 * the suffix only when its name is held there by the other role. Runs before
 * the board goes, so the storage cascade finds nothing.
 */
export const rehomeBoardTaskTypes = async (
  tx: Prisma.TransactionClient,
  from: BoardRef,
  to: BoardRef,
): Promise<void> => {
  if (from.id === to.id) return
  const source = await tx.board.findUnique({ where: { id: from.id }, select: { name: true } })
  const types = await tx.taskType.findMany({
    where: { boardId: from.id },
    select: { id: true, ...movableSelect },
    orderBy: TASK_TYPE_ORDER,
  })
  for (const type of types) {
    const resolved = await resolveOnBoard(tx, to.id, type, source?.name ?? '')
    if ('existing' in resolved) {
      await tx.task.updateMany({ where: { typeId: type.id }, data: { typeId: resolved.existing } })
      await tx.taskType.delete({ where: { id: type.id } })
      continue
    }
    await tx.taskType.update({
      where: { id: type.id },
      data: {
        boardId: to.id,
        name: resolved.free,
        normalizedName: normalizeLabelName(resolved.free),
        systemNameKey: keyFor(type, resolved.free),
        position: await nextTaskTypePosition(tx, to.id),
      },
    })
  }
}
