import { z } from 'zod'

import { ProjectIdSchema, TaskIdSchema } from '@nessie/executor-protocol/ids'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

import { BoardColumnSystemNameKeySchema } from './boards.js'
import { TaskStatusSchema, type TaskStatus } from './lifecycle.js'
import { TaskTypeSummarySchema } from './task-types.js'

/**
 * Ticket dependencies: a ticket waits for any number of other tickets of its
 * team, and any number wait for it
 * (docs/standards/ticket-numbers-and-dependencies.md). Not the epic a ticket
 * is in, and not a workflow's dependencies: nothing starts or stops because of
 * one.
 */
export const TASK_DEPENDENCY_LIMIT = 50

/** A ticket at the other end of a dependency, as the reader may read it. */
export const TaskDependencyTicketSchema = z.object({
  id: TaskIdSchema,
  key: z.string().nullable(),
  number: z.number().int().positive().nullable(),
  /** What to call it: its title, else its excerpt; null when it has neither. */
  title: z.string().nullable(),
  /** Null is "No type". */
  type: TaskTypeSummarySchema.nullable(),
  status: TaskStatusSchema,
  archivedAt: TimestampSchema.nullable(),
  projectId: ProjectIdSchema.nullable(),
  projectName: z.string().nullable(),
  /** The column it is in on its own board; null when archived or in none. */
  columnName: z.string().nullable(),
  /** Set while that column keeps its seeded name, which an app translates. */
  columnSystemNameKey: BoardColumnSystemNameKeySchema.nullable().default(null),
})
export type TaskDependencyTicket = z.infer<typeof TaskDependencyTicketSchema>

/**
 * Both sides of a ticket's dependencies, oldest first. A ticket the reader may
 * not read is left out without a count: nothing says it exists.
 */
export const TaskDependenciesSchema = z.object({
  /** What this ticket waits for. */
  dependencies: TaskDependencyTicketSchema.array(),
  /** What waits for this ticket. */
  blocking: TaskDependencyTicketSchema.array(),
})
export type TaskDependencies = z.infer<typeof TaskDependenciesSchema>

export const TaskDependenciesRecordSchema = TaskDependenciesSchema.extend({ taskId: TaskIdSchema })
export type TaskDependenciesRecord = z.infer<typeof TaskDependenciesRecordSchema>

/** Statuses that close a prerequisite so waiting tickets no longer wait on it. */
export const CLOSED_DEPENDENCY_STATUSES = ['done', 'cancelled'] as const

/** Whether a ticket waiting for one with this status still waits. */
export const isOpenDependency = (status: TaskStatus): boolean => status !== 'done' && status !== 'cancelled'

/** Ids of tickets this one waits for, given when it is created or added later. */
export const DependsOnTaskIdsSchema = z.array(z.string().uuid()).max(TASK_DEPENDENCY_LIMIT)

export const AddTaskDependenciesBodySchema = z.object({
  dependsOnTaskIds: DependsOnTaskIdsSchema.min(1),
}).strict()
export type AddTaskDependenciesBody = z.infer<typeof AddTaskDependenciesBodySchema>

/**
 * What the one writer refuses, whole: one bad ticket in a batch adds none.
 *
 * - `DEPENDENCY_NOT_FOUND`: no such ticket the caller can read in this team.
 * - `DEPENDENCY_SELF`: a ticket waiting for itself.
 * - `DEPENDENCY_CYCLE`: the other ticket already waits for this one, directly
 *   or through others.
 * - `DEPENDENCY_LIMIT`: more than `TASK_DEPENDENCY_LIMIT` on one ticket.
 */
export const TASK_DEPENDENCY_ERROR_CODES = [
  'DEPENDENCY_NOT_FOUND', 'DEPENDENCY_SELF', 'DEPENDENCY_CYCLE', 'DEPENDENCY_LIMIT',
] as const
export type TaskDependencyErrorCode = (typeof TASK_DEPENDENCY_ERROR_CODES)[number]

export type TaskDependencyRefusal = {
  error: TaskDependencyErrorCode
  /** The ticket named in the call that was refused; absent for the limit. */
  dependsOnTaskId?: string
  /**
   * For a circle: the tickets it runs through, from the one named back to the
   * ticket that would wait. Absent when the caller may not read all of them.
   */
  path?: { id: string; key: string | null; title: string | null }[]
}

export const isTaskDependencyErrorCode = (value: unknown): value is TaskDependencyErrorCode =>
  typeof value === 'string' && (TASK_DEPENDENCY_ERROR_CODES as readonly string[]).includes(value)

/** A refusal in the words a program or an agent reads back; the apps word each code themselves. */
export const taskDependencyRefusalSentence = (refusal: TaskDependencyRefusal): string => {
  switch (refusal.error) {
    case 'DEPENDENCY_NOT_FOUND':
      return `No ticket ${refusal.dependsOnTaskId ?? 'by that id'} that you can read in this team. Nothing was changed.`
    case 'DEPENDENCY_SELF':
      return 'A ticket cannot depend on itself. Nothing was changed.'
    case 'DEPENDENCY_CYCLE': {
      const path = refusal.path?.map((ticket) => ticket.key ?? ticket.title ?? ticket.id).join(' → ')
      return `Ticket ${refusal.path?.[0]?.key ?? refusal.dependsOnTaskId ?? ''} already waits for this one, so this `
        + `dependency would make a circle${path ? ` (${path})` : ''}. Nothing was changed.`
    }
    case 'DEPENDENCY_LIMIT':
      return `A ticket can depend on ${TASK_DEPENDENCY_LIMIT} tickets at most. Nothing was changed.`
  }
}
