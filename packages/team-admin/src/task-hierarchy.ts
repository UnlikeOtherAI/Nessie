import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  TaskEventOrigin,
  TaskHierarchyErrorCode,
  TaskHierarchyErrorField,
  TaskTypeRole,
} from '@nessie/schemas'

import { resolveTaskHomeBoard } from './board-placement.js'
import { isUuid } from './task-access.js'
import { recordTaskEvent, type TaskEventScope, type TaskEventWriter } from './task-event-dispatch.js'

/**
 * Epics: the one writer of `Task.parentTaskId`
 * (docs/standards/ticket-types-and-epics.md → "The hierarchy").
 *
 * An epic is an ordinary ticket whose type has the `epic` role, and it holds
 * tickets of its own board, one level deep. The rules — a parent is an epic
 * (H2), an epic has no parent (H3), a parent and its tickets share a home
 * board (H4), a new parent is open (H5), a ticket with tickets keeps an epic
 * type (H6), type and parent need a board (H7), an epic is in no sprint (H8)
 * — are decided here and nowhere else. The storage layer holds only H1, the
 * `tasks_parent_not_self` CHECK.
 *
 * A write decides twice from the same pure judge (`judgeTaskHierarchy`):
 * unlocked first (`planTaskHierarchy`, before any provider write-back, as
 * `planTaskLabels` runs), then under the row locks of the ticket and of an
 * epic it newly names, then its project's (`lockAndCheckTaskHierarchy`) —
 * rows before the project, the order every task `UPDATE` already takes
 * through `tasks_protect_archived_board`. Every other write in the project
 * needs that project row, so under it no parent's role or board can change
 * and no epic can gain a ticket: the check and the write see one state.
 *
 * Reads that show an epic, or a ticket's link to one, live beside this in
 * `task-hierarchy-reads.ts`.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type TaskHierarchyError = {
  error: TaskHierarchyErrorCode
  /** The body key the refusal is about, so a form puts its sentence on that field. */
  field: TaskHierarchyErrorField
  /** `EPIC_HAS_CHILDREN`: how many tickets the epic holds. */
  count?: number
}

export const isTaskHierarchyError = (value: unknown): value is TaskHierarchyError =>
  typeof value === 'object' && value !== null && 'error' in value && 'field' in value

/** The ticket as a write finds it; a null `id` is a ticket being created. */
export type HierarchyTicket = {
  id: string | null
  organizationId: string
  projectId: string | null
  boardId: string | null
  typeId: string | null
  parentTaskId: string | null
  iterationId: string | null
}

/** What a write asks to change. An absent key leaves that value alone. */
export type HierarchyPatch = {
  typeId?: string | null
  parentTaskId?: string | null
  /** Only a create names its sprint here; an update keeps the ticket's own. */
  iterationId?: string | null
}

/**
 * What an epic in a sprint does to the write: a create or a sprint change is
 * refused, while a ticket *becoming* an epic leaves its sprint in the same
 * write — the dialog has no sprint field a refusal could send a person to.
 */
export type IterationOnEpic = 'refuse' | 'clear'

/** A parent as the judge needs it, loaded only when a write names a new one. */
type ParentFacts =
  | { found: false }
  | { found: true; homeBoardId: string | null; role: TaskTypeRole | null; closed: boolean }

/** Everything the judge decides from, already loaded, so it stays pure. */
export type HierarchyFacts = {
  ticketId: string | null
  homeBoardId: string | null
  /** Its type's role after the write; null is "No type". */
  role: TaskTypeRole | null
  /** The write changes the ticket's type. */
  typeChanged: boolean
  /** Its epic after the write. */
  parentId: string | null
  /** The write names a different epic than the ticket has. */
  parentChanged: boolean
  parent: ParentFacts | null
  /** Its sprint after the write. */
  iterationId: string | null
  /** How many tickets it holds, counted when a type change could take the epic role away. */
  childCount: number
}

export type HierarchyVerdict = TaskHierarchyError | { clearIteration: boolean }

const refuse = (error: TaskHierarchyErrorCode, field: TaskHierarchyErrorField): TaskHierarchyError =>
  ({ error, field })

/** H2–H8 over loaded facts. The pre-check and the locked re-check both ask this, so they cannot drift. */
export const judgeTaskHierarchy = (facts: HierarchyFacts, iterationOnEpic: IterationOnEpic): HierarchyVerdict => {
  const isEpic = facts.role === 'epic'
  if (facts.parentId !== null) {
    if (facts.parentChanged) {
      const parent = facts.parent
      if (!parent?.found || facts.homeBoardId === null) return refuse('PARENT_NOT_FOUND', 'parentTaskId')
      // H1 before the rest, in the words that fit what the ticket is.
      if (facts.parentId === facts.ticketId) {
        return refuse(isEpic ? 'EPIC_CANNOT_HAVE_PARENT' : 'PARENT_NOT_EPIC', 'parentTaskId')
      }
      if (parent.homeBoardId !== facts.homeBoardId) return refuse('PARENT_OTHER_BOARD', 'parentTaskId')
      if (parent.role !== 'epic') return refuse('PARENT_NOT_EPIC', 'parentTaskId')
      if (parent.closed) return refuse('PARENT_CLOSED', 'parentTaskId')
    }
    // A child that becomes an epic has to leave its epic in the same write.
    if (isEpic) return refuse('EPIC_CANNOT_HAVE_PARENT', facts.parentChanged ? 'parentTaskId' : 'typeId')
  }
  if (!isEpic && facts.childCount > 0) return { error: 'EPIC_HAS_CHILDREN', field: 'typeId', count: facts.childCount }
  if (isEpic && facts.iterationId !== null) {
    return iterationOnEpic === 'refuse' ? refuse('EPIC_NOT_IN_ITERATION', 'iterationId') : { clearIteration: true }
  }
  return { clearIteration: false }
}

const roleOfType = async (db: Db, typeId: string | null): Promise<TaskTypeRole | null> => {
  if (!typeId || !isUuid(typeId)) return null
  return (await db.taskType.findUnique({ where: { id: typeId }, select: { role: true } }))?.role ?? null
}

const loadParentFacts = async (
  db: Db,
  organizationId: string,
  parentId: string,
): Promise<ParentFacts> => {
  const row = isUuid(parentId)
    ? await db.task.findFirst({
        where: { id: parentId, organizationId },
        select: {
          projectId: true,
          boardId: true,
          status: true,
          archivedAt: true,
          type: { select: { role: true } },
        },
      })
    : null
  if (!row?.projectId) return { found: false }
  const home = await resolveTaskHomeBoard(db, row)
  return {
    found: true,
    homeBoardId: home?.id ?? null,
    role: row.type?.role ?? null,
    closed: row.archivedAt !== null || row.status === 'failed' || row.status === 'cancelled',
  }
}

/** The facts for one write, read through `db` — the root client, or a transaction holding the locks. */
export const loadHierarchyFacts = async (
  db: Db,
  ticket: HierarchyTicket,
  patch: HierarchyPatch,
): Promise<HierarchyFacts> => {
  const typeId = patch.typeId !== undefined ? patch.typeId : ticket.typeId
  const parentId = patch.parentTaskId !== undefined ? patch.parentTaskId : ticket.parentTaskId
  const iterationId = patch.iterationId !== undefined ? patch.iterationId : ticket.iterationId
  const typeChanged = typeId !== ticket.typeId
  const parentChanged = parentId !== ticket.parentTaskId
  const role = await roleOfType(db, typeId)
  const home = parentChanged && parentId !== null ? await resolveTaskHomeBoard(db, ticket) : null
  // Only a type change can take the epic role from a ticket that holds tickets.
  const childCount = ticket.id && typeChanged && role !== 'epic'
    ? await db.task.count({ where: { parentTaskId: ticket.id } })
    : 0
  return {
    ticketId: ticket.id,
    homeBoardId: home?.id ?? null,
    role,
    typeChanged,
    parentId,
    parentChanged,
    parent: parentChanged && parentId !== null ? await loadParentFacts(db, ticket.organizationId, parentId) : null,
    iterationId,
    childCount,
  }
}

/** What a write that passed will do about the hierarchy, beside its own fields. */
export type TaskHierarchyPlan = {
  ticket: HierarchyTicket
  patch: HierarchyPatch
  iterationOnEpic: IterationOnEpic
  /** The ticket leaves its sprint in the same write (H8). */
  clearIteration: boolean
  /** The epic the write moves it between, when it names a different one. */
  parentChange: { from: string | null; to: string | null } | null
}

const planFrom = (
  ticket: HierarchyTicket,
  patch: HierarchyPatch,
  iterationOnEpic: IterationOnEpic,
  verdict: { clearIteration: boolean },
): TaskHierarchyPlan => {
  const to = patch.parentTaskId !== undefined ? patch.parentTaskId : ticket.parentTaskId
  return {
    ticket,
    patch,
    iterationOnEpic,
    clearIteration: verdict.clearIteration,
    parentChange: to !== ticket.parentTaskId ? { from: ticket.parentTaskId, to } : null,
  }
}

/** Whether a write touches the hierarchy at all: a type, an epic, or a create's sprint beside a type. */
export const touchesTaskHierarchy = (patch: HierarchyPatch): boolean =>
  patch.typeId !== undefined || patch.parentTaskId !== undefined

/**
 * Whether the caller may read a ticket a write names as its epic — the same
 * gate its door reads tickets through. An epic the caller cannot read is no
 * epic at all to them (`PARENT_NOT_FOUND`), so an id never confirms a ticket
 * exists. Absent: the door already gates by project, and nothing narrower.
 */
export type ParentReadable = (parentTaskId: string) => Promise<boolean>

/**
 * The unlocked pre-check: H2–H8 against the state after `patch`. It runs
 * before any provider write-back, so a refusal never follows a write that
 * already reached Jira.
 */
export const planTaskHierarchy = async (
  db: Db,
  ticket: HierarchyTicket,
  patch: HierarchyPatch,
  iterationOnEpic: IterationOnEpic,
  options: { parentReadable?: ParentReadable | undefined } = {},
): Promise<TaskHierarchyPlan | TaskHierarchyError> => {
  const named = patch.parentTaskId
  if (named && named !== ticket.parentTaskId && options.parentReadable && !(await options.parentReadable(named))) {
    return refuse('PARENT_NOT_FOUND', 'parentTaskId')
  }
  const verdict = judgeTaskHierarchy(await loadHierarchyFacts(db, ticket, patch), iterationOnEpic)
  if ('error' in verdict) return verdict
  return planFrom(ticket, patch, iterationOnEpic, verdict)
}

/** Thrown inside a write's transaction to roll it back with the refusal the locked re-check found. */
export class TaskHierarchyRefusal extends Error {
  constructor(readonly refusal: TaskHierarchyError) {
    super(refusal.error)
  }
}

/** Ticket rows `FOR UPDATE`, in id order: two writes locking rows this way never wait on each other in a circle. */
export const lockTaskRows = async (tx: Prisma.TransactionClient, taskIds: readonly string[]): Promise<void> => {
  const ids = [...new Set(taskIds)].filter(isUuid).sort()
  if (ids.length === 0) return
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM tasks WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE
  `)
}

/**
 * The ticket rows a write will lock, in id order, then its project's row:
 * the two locks every task `UPDATE` takes, in the order it takes them (the
 * row, then the project through `tasks_protect_archived_board`). Taking the
 * project first would deadlock against an ordinary save of the same ticket.
 */
export const lockTaskRowsThenProject = async (
  tx: Prisma.TransactionClient,
  taskIds: readonly string[],
  projectId: string,
): Promise<void> => {
  await lockTaskRows(tx, taskIds)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`)
}

/**
 * The rows a hierarchy write locks: the ticket, and the epic it names. The
 * epic's row is not written, but the link's foreign-key check takes a share
 * lock on it — after this write holds the project. A writer holding that
 * epic's row and waiting on the project (a type change, a move) would then
 * wait on this one while this one waits on it: `40P01`. Locked with the
 * ticket's, in id order, before the project, the two queue on the row instead.
 */
const hierarchyRowIds = ({ ticket, patch }: Pick<TaskHierarchyPlan, 'ticket' | 'patch'>): string[] => [
  ...(ticket.id ? [ticket.id] : []),
  ...(patch.parentTaskId ? [patch.parentTaskId] : []),
]

/**
 * A hierarchy write's rows, for a write that takes another row lock of its
 * own before `lockAndCheckTaskHierarchy` (the type change's): taken first,
 * so every row is still taken in id order.
 */
export const lockTaskHierarchyRows = (tx: Prisma.TransactionClient, plan: TaskHierarchyPlan): Promise<void> =>
  lockTaskRows(tx, hierarchyRowIds(plan))

/**
 * The same judgement again, under the locks, against the ticket as it now
 * stands. A concurrent write that changed a fact the plan relied on — the
 * parent became a Bug, moved board, gained or lost a ticket — refuses this
 * one with the same typed error, by throwing `TaskHierarchyRefusal`.
 */
export const lockAndCheckTaskHierarchy = async (
  tx: Prisma.TransactionClient,
  plan: TaskHierarchyPlan,
): Promise<TaskHierarchyPlan> => {
  const { ticket, patch } = plan
  if (!ticket.projectId) {
    // A projectless task has no board: it carries neither a type nor an epic.
    const verdict = judgeTaskHierarchy(await loadHierarchyFacts(tx, ticket, patch), plan.iterationOnEpic)
    if ('error' in verdict) throw new TaskHierarchyRefusal(verdict)
    return plan
  }
  await lockTaskRowsThenProject(tx, hierarchyRowIds(plan), ticket.projectId)
  const current = ticket.id
    ? await tx.task.findUnique({
        where: { id: ticket.id },
        select: { boardId: true, typeId: true, parentTaskId: true, iterationId: true },
      })
    : null
  const locked: HierarchyTicket = current ? { ...ticket, ...current } : ticket
  const verdict = judgeTaskHierarchy(await loadHierarchyFacts(tx, locked, patch), plan.iterationOnEpic)
  if ('error' in verdict) throw new TaskHierarchyRefusal(verdict)
  return planFrom(locked, patch, plan.iterationOnEpic, verdict)
}

/** Run a write that checks the hierarchy under its locks, answering the refusal it threw as a value. */
export const catchTaskHierarchyRefusal = async <T>(write: () => Promise<T>): Promise<T | TaskHierarchyError> => {
  try {
    return await write()
  } catch (error) {
    if (error instanceof TaskHierarchyRefusal) return error.refusal
    throw error
  }
}

/**
 * `parent_changed`: history only, never dispatched (it is not a ticket-trigger
 * event type). `reason: 'moved_board'` marks a ticket that left its epic
 * because it moved to another board, which nobody chose on its own.
 */
export const recordParentChanged = (
  tx: TaskEventWriter,
  input: {
    taskId: string
    scope: TaskEventScope
    authorship: { by?: string | null; origin: TaskEventOrigin }
    from: string | null
    to: string | null
    reason?: 'moved_board'
  },
): Promise<{ id: string } | null> => {
  if (input.from === input.to) return Promise.resolve(null)
  return recordTaskEvent(tx, {
    taskId: input.taskId,
    eventType: 'parent_changed',
    payload: {
      ...(input.authorship.by ? { by: input.authorship.by } : {}),
      origin: input.authorship.origin,
      from: input.from,
      to: input.to,
      ...(input.reason ? { reason: input.reason } : {}),
    },
    scope: input.scope,
  })
}

/**
 * A ticket leaving its board takes nothing of the tree with it (H4): an epic
 * that still holds tickets is refused, and a child leaves its epic, recorded.
 * Called by the move inside its transaction, under the ticket's row lock,
 * only when the resolved home board really changes. Returns the epic the
 * ticket left, for the move to report.
 */
export const detachForBoardMove = async (
  tx: Prisma.TransactionClient,
  input: {
    taskId: string
    projectId: string
    scope: TaskEventScope
    authorship: { by?: string | null; origin: TaskEventOrigin }
  },
): Promise<{ leftEpicId: string | null }> => {
  await lockTaskRowsThenProject(tx, [input.taskId], input.projectId)
  const count = await tx.task.count({ where: { parentTaskId: input.taskId } })
  if (count > 0) throw new TaskHierarchyRefusal({ error: 'EPIC_HAS_CHILDREN', field: 'columnId', count })
  const row = await tx.task.findUnique({ where: { id: input.taskId }, select: { parentTaskId: true } })
  const from = row?.parentTaskId ?? null
  if (from === null) return { leftEpicId: null }
  await tx.task.update({ where: { id: input.taskId }, data: { parentTaskId: null, parentPosition: null } })
  await recordParentChanged(tx, { ...input, from, to: null, reason: 'moved_board' })
  return { leftEpicId: from }
}
