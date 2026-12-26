import type { Prisma, PrismaClient } from '@prisma/client'
import {
  isOpenDependency, parseProjectId, parseTaskId, ticketKey,
  type TaskDependencies, type TaskDependencyTicket,
} from '@nessie/schemas'

import { readTaskBoardLocations } from './board-placement.js'
import { mapTaskTypeSummary, taskTypeSummarySelect } from './project-task-records.js'
import type { TicketReadable } from './task-hierarchy-reads.js'

/**
 * The reads that show a ticket's dependencies
 * (docs/standards/ticket-numbers-and-dependencies.md → "Reads"). A dependency
 * may cross projects of the team, so each end is asked for on its own: the
 * caller's ticket visibility inside the query, then its run-derived rule. A
 * ticket the reader may not read is left out and never counted.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type DependencyReader = {
  /** The reader's ticket visibility, team first (`projectTaskVisibilityWhere`, `personReadableTaskWhere`). */
  visible: Prisma.TaskWhereInput
  isReadable: TicketReadable
}

const NO_DEPENDENCIES: TaskDependencies = { dependencies: [], blocking: [] }

const ticketSelect = {
  id: true, number: true, title: true, purpose: true, status: true, archivedAt: true,
  runId: true, projectId: true, boardId: true,
  project: { select: { name: true, abbreviation: true } },
  type: { select: taskTypeSummarySelect },
} satisfies Prisma.TaskSelect

/** Tickets by id, as this reader may read them; one they may not is absent. */
export const readDependencyTickets = async (
  db: Db, ids: readonly string[], reader: DependencyReader,
): Promise<Map<string, TaskDependencyTicket>> => {
  if (ids.length === 0) return new Map()
  const found = await db.task.findMany({
    where: {
      id: { in: [...new Set(ids)] },
      AND: [reader.visible, { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] }],
    },
    select: ticketSelect,
  })
  const readable = await Promise.all(found.map(reader.isReadable))
  const rows = found.filter((_, index) => readable[index])
  const locations = await readTaskBoardLocations(db, rows)
  return new Map(rows.map((row) => [row.id, {
    id: parseTaskId(row.id),
    key: ticketKey(row.project?.abbreviation, row.number),
    number: row.number,
    title: row.title ?? row.purpose ?? null,
    type: mapTaskTypeSummary(row.type),
    status: row.status,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    projectId: row.projectId ? parseProjectId(row.projectId) : null,
    projectName: row.project?.name ?? null,
    columnName: row.archivedAt ? null : locations.get(row.id)?.column ?? null,
    columnSystemNameKey: row.archivedAt ? null : locations.get(row.id)?.columnSystemNameKey ?? null,
  }]))
}

/** Both sides of one ticket's dependencies. The caller has already decided the ticket itself is readable. */
export const readTaskDependencies = async (
  db: Db, taskId: string, reader: DependencyReader,
): Promise<TaskDependencies> => {
  const edges = await db.taskDependency.findMany({
    where: { OR: [{ taskId }, { dependsOnTaskId: taskId }] },
    orderBy: [{ createdAt: 'asc' }, { dependsOnTaskId: 'asc' }, { taskId: 'asc' }],
    select: { taskId: true, dependsOnTaskId: true },
  })
  if (edges.length === 0) return NO_DEPENDENCIES
  const tickets = await readDependencyTickets(
    db, edges.map((edge) => (edge.taskId === taskId ? edge.dependsOnTaskId : edge.taskId)), reader)
  return {
    dependencies: edges.flatMap((edge) => (edge.taskId === taskId ? tickets.get(edge.dependsOnTaskId) ?? [] : [])),
    blocking: edges.flatMap((edge) => (edge.taskId === taskId ? [] : tickets.get(edge.taskId) ?? [])),
  }
}

/** How many unfinished tickets each of these waits for, as the reader may read them; none is absent. */
export const countOpenDependencies = async (
  db: Db, taskIds: readonly string[], reader: DependencyReader,
): Promise<Map<string, number>> => {
  const counts = new Map<string, number>()
  if (taskIds.length === 0) return counts
  // Probe the indexed edge table first so boards with no dependencies skip
  // planning the multi-join `dependsOn` visibility predicate altogether.
  const edges = await db.taskDependency.findMany({
    where: { taskId: { in: [...taskIds] } },
    select: { taskId: true, dependsOnTaskId: true },
  })
  if (edges.length === 0) return counts
  const targetIds = [...new Set(edges.map((edge) => edge.dependsOnTaskId))]
  const targets = await db.task.findMany({
    where: {
      id: { in: targetIds },
      AND: [reader.visible, { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] }],
    },
    select: { id: true, runId: true, status: true },
  })
  const openTargets = targets.filter((target) => isOpenDependency(target.status))
  const readable = await Promise.all(openTargets.map((target) => reader.isReadable(target)))
  const readableOpenIds = new Set<string>()
  openTargets.forEach((target, index) => {
    if (readable[index]) readableOpenIds.add(target.id)
  })
  for (const edge of edges) {
    if (readableOpenIds.has(edge.dependsOnTaskId)) {
      counts.set(edge.taskId, (counts.get(edge.taskId) ?? 0) + 1)
    }
  }
  return counts
}
