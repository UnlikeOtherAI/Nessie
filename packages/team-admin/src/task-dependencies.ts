import { Prisma, type PrismaClient } from '@prisma/client'
import {
  CLOSED_DEPENDENCY_STATUSES,
  TASK_DEPENDENCY_LIMIT,
  ticketKey,
  type TaskDependencyRefusal,
} from '@nessie/schemas'

import { findAccessibleTask, isUuid, taskEventAuthorship, type TaskActor } from './task-access.js'
import { recordTaskEvent, type TaskEventScope } from './task-event-dispatch.js'
import { lockTaskRows, type ParentReadable } from './task-hierarchy.js'

/**
 * Ticket dependencies: the one writer of `task_dependencies`
 * (docs/standards/ticket-numbers-and-dependencies.md → "Dependencies").
 *
 * A ticket may wait for tickets of any project of the team that its writer can
 * read, and tickets never wait for each other in a circle. The circle check
 * reads the whole chain, so every change in an organisation takes one advisory
 * lock first: two people adding opposite halves of a circle at the same moment
 * are checked one after the other. Then the named ticket rows, in id order,
 * before anything that locks a project — the order every ticket write takes.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type TaskDependencyChange = {
  taskId: string
  /** Tickets this one should wait for; one it already waits for is left as it is. */
  add?: readonly string[]
  /** Tickets it should stop waiting for. */
  remove?: readonly string[]
}

export type TaskDependencyChangeResult = {
  taskId: string
  projectId: string | null
  added: string[]
  removed: string[]
}

export type TaskDependencyError = TaskDependencyRefusal | { error: 'NOT_FOUND' }

const unique = (ids: readonly string[] = []): string[] => [...new Set(ids.map((id) => id.toLowerCase()))]

/**
 * The first ticket a new ticket names that its writer may not read. Asked
 * through the door's own read gate, so an id never confirms a ticket exists; a
 * door with no gate names none.
 */
export const refuseUnreadableDependencies = async (
  ids: readonly string[], readable: ParentReadable | undefined,
): Promise<TaskDependencyRefusal | null> => {
  for (const id of ids) {
    if (!isUuid(id) || !readable || !(await readable(id))) {
      return { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: id }
    }
  }
  return null
}

/**
 * The dependencies of a ticket that was just created in this transaction.
 * Nothing waits for a new ticket, so it cannot close a circle. The caller
 * locked the rows named, before its project's.
 */
export const linkNewTaskDependencies = async (
  tx: Prisma.TransactionClient, taskId: string, dependsOnTaskIds: readonly string[],
): Promise<void> => {
  if (dependsOnTaskIds.length === 0) return
  await tx.taskDependency.createMany({
    data: dependsOnTaskIds.map((dependsOnTaskId) => ({ taskId, dependsOnTaskId })),
  })
}

/** Lock the tickets a new ticket will wait for; the first one gone since it was checked is refused. */
export const lockNewTaskDependencies = async (
  tx: Prisma.TransactionClient, dependsOnTaskIds: readonly string[], parentTaskId: string | undefined,
): Promise<TaskDependencyRefusal | null> => {
  if (dependsOnTaskIds.length === 0) return null
  await lockTaskRows(tx, [...dependsOnTaskIds, ...(parentTaskId ? [parentTaskId] : [])])
  const rows = await tx.task.findMany({ where: { id: { in: [...dependsOnTaskIds] } }, select: { id: true } })
  const found = new Set(rows.map((row) => row.id))
  const gone = dependsOnTaskIds.find((id) => !found.has(id))
  return gone ? { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: gone } : null
}

type Edge = { task_id: string; depends_on_task_id: string }

/** Every dependency reachable from these tickets. `UNION` visits a ticket once, however many ways lead to it. */
const reachableEdges = (db: Db, from: readonly string[]): Promise<Edge[]> => db.$queryRaw<Edge[]>(Prisma.sql`
  WITH RECURSIVE reach(id) AS (
    SELECT unnest(${[...from]}::uuid[])
    UNION
    SELECT e.depends_on_task_id FROM task_dependencies e JOIN reach r ON e.task_id = r.id
  )
  SELECT e.task_id::text, e.depends_on_task_id::text
  FROM task_dependencies e JOIN reach r ON e.task_id = r.id
`)

/** The shortest chain by which `from` already waits for `to`, both ends included, or null. */
export const dependencyPath = (edges: readonly Edge[], from: string, to: string): string[] | null => {
  const next = new Map<string, string[]>()
  for (const edge of edges) next.set(edge.task_id, [...(next.get(edge.task_id) ?? []), edge.depends_on_task_id])
  const cameFrom = new Map<string, string | null>([[from, null]])
  const queue = [from]
  for (let index = 0; index < queue.length; index += 1) {
    const at = queue[index]!
    if (at === to) {
      const path: string[] = []
      for (let step: string | null = at; step !== null; step = cameFrom.get(step) ?? null) path.unshift(step)
      return path
    }
    for (const id of next.get(at) ?? []) {
      if (cameFrom.has(id)) continue
      cameFrom.set(id, at)
      queue.push(id)
    }
  }
  return null
}

/** The circle in words, only when the writer may read every ticket it runs through. */
const describePath = async (
  tx: Prisma.TransactionClient, ids: readonly string[], readable: (id: string) => Promise<boolean>,
): Promise<TaskDependencyRefusal['path']> => {
  for (const id of ids) if (!(await readable(id))) return undefined
  const rows = await tx.task.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, number: true, title: true, purpose: true, project: { select: { abbreviation: true } } },
  })
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => {
    const row = byId.get(id)
    return row ? [{ id, key: ticketKey(row.project?.abbreviation, row.number), title: row.title ?? row.purpose }] : []
  })
}

const recordDependenciesChanged = (
  tx: Prisma.TransactionClient,
  input: { taskId: string; scope: TaskEventScope; actor: TaskActor; added: string[]; removed: string[] },
) => recordTaskEvent(tx, {
  taskId: input.taskId,
  eventType: 'dependencies_changed',
  payload: { ...taskEventAuthorship(input.actor), added: input.added, removed: input.removed },
  scope: input.scope,
})

/**
 * Add and remove what a ticket waits for, whole or not at all. Adding a
 * dependency it has, or removing one it does not have, changes nothing and
 * writes no history.
 */
export const changeTaskDependencies = async (
  prisma: PrismaClient,
  actor: TaskActor,
  change: TaskDependencyChange,
  options: {
    /** The door's run-derived read rule, beside the team and project entitlement asked here. */
    readable?: ParentReadable
  } = {},
): Promise<TaskDependencyChangeResult | TaskDependencyError> => {
  const add = unique(change.add)
  const remove = unique(change.remove).filter((id) => !add.includes(id))
  const target = await findAccessibleTask(prisma, actor, change.taskId)
  if (!target) return { error: 'NOT_FOUND' }
  if (add.includes(target.id)) return { error: 'DEPENDENCY_SELF', dependsOnTaskId: target.id }
  const mayRead = async (db: Db, id: string): Promise<boolean> =>
    Boolean(await findAccessibleTask(db, actor, id)) && (!options.readable || await options.readable(id))
  for (const id of [...add, ...remove]) {
    if (!(await mayRead(prisma, id))) return { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: id }
  }

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`task-dependencies:${actor.organizationId}`}, 0))`)
    await lockTaskRows(tx, [target.id, ...add, ...remove])
    // Reach is asked again under the locks: a move may have taken a ticket out
    // of the caller's projects while this write waited.
    const locked = await findAccessibleTask(tx, actor, target.id)
    if (!locked) return { error: 'NOT_FOUND' as const }
    for (const id of add) {
      if (!(await findAccessibleTask(tx, actor, id))) return { error: 'DEPENDENCY_NOT_FOUND' as const, dependsOnTaskId: id }
    }
    const existing = new Set((await tx.taskDependency.findMany({
      where: { taskId: target.id }, select: { dependsOnTaskId: true },
    })).map((edge) => edge.dependsOnTaskId))
    const added = add.filter((id) => !existing.has(id))
    const removed = remove.filter((id) => existing.has(id))
    if (added.length > 0 && existing.size + added.length - removed.length > TASK_DEPENDENCY_LIMIT) {
      return { error: 'DEPENDENCY_LIMIT' as const }
    }
    if (added.length > 0) {
      const edges = await reachableEdges(tx, added)
      for (const id of added) {
        const path = dependencyPath(edges, id, target.id)
        if (!path) continue
        const described = await describePath(tx, path, (step) => mayRead(tx, step))
        return { error: 'DEPENDENCY_CYCLE' as const, dependsOnTaskId: id, ...(described ? { path: described } : {}) }
      }
    }
    if (removed.length > 0) {
      await tx.taskDependency.deleteMany({ where: { taskId: target.id, dependsOnTaskId: { in: removed } } })
    }
    await linkNewTaskDependencies(tx, target.id, added)
    if (added.length + removed.length > 0) {
      await recordDependenciesChanged(tx, {
        taskId: target.id, actor, added, removed,
        scope: { organizationId: locked.organizationId, projectId: locked.projectId },
      })
    }
    return { taskId: target.id, projectId: locked.projectId, added, removed }
  })
}

/**
 * Notify live agent-owned tickets that depended on `taskId` once closing it
 * (`done` or `cancelled`) leaves them with zero remaining open prerequisites.
 */
export const emitDependencyUnblockedEvents = async (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string
    taskId: string
    closingStatus: 'done' | 'cancelled'
    authorship: Record<string, unknown>
  },
): Promise<void> => {
  const dependents = await tx.taskDependency.findMany({
    where: {
      dependsOnTaskId: input.taskId,
      task: {
        organizationId: input.organizationId,
        archivedAt: null,
        agentWork: { some: { status: { in: ['active', 'queued', 'waiting_machine'] } } },
        dependencies: {
          none: { dependsOn: { archivedAt: null, status: { notIn: [...CLOSED_DEPENDENCY_STATUSES] } } },
        },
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
      payload: {
        ...input.authorship,
        unblockedByTaskId: input.taskId,
        unblockedByStatus: input.closingStatus,
      },
      scope: { organizationId: input.organizationId, projectId: dep.task.projectId },
    })
  }
}
