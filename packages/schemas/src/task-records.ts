import { z } from 'zod'

import {
  AgentIdSchema,
  OrganizationIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  TaskIdSchema,
  UserIdSchema,
} from './ids.js'
import { TaskExternalLinkRecordSchema } from './board-sources.js'
import { TaskStatusSchema } from './lifecycle.js'
import { TaskLabelSummarySchema } from './task-labels.js'
import { TaskTypeSummarySchema } from './task-types.js'
import { TimestampSchema } from './schema-primitives.js'

/**
 * The task record the admin renders directly (board cards, the task detail
 * pane, the tasks list). Lives here — not `api/src/contracts/tasks-board.ts`
 * — because the admin has no import path into `api/src`; the API contract
 * file re-exports this schema so route handlers keep one import surface
 * (docs/architecture.md, "shared runtime schemas").
 */
export const TaskPrioritySchema = z.enum(['low', 'medium', 'high', 'urgent'])
export type TaskPriority = z.infer<typeof TaskPrioritySchema>

export const TaskRecordSchema = z.object({
  id: TaskIdSchema,
  organizationId: OrganizationIdSchema,
  projectId: ProjectIdSchema.nullable(),
  /** The board this task lives on; null ⇒ the project's default board. */
  boardId: z.string().uuid().nullable(),
  iterationId: z.string().uuid().nullable(),
  storyPoints: z.number().int().nullable(),
  fieldValues: z.record(z.string().uuid(), z.unknown()),
  externalLink: TaskExternalLinkRecordSchema.nullable(),
  agentId: AgentIdSchema.nullable(),
  parentTaskId: TaskIdSchema.nullable(),
  /**
   * What the ticket is on its home board; null is "No type". Defaults to null
   * so a record without it still parses: an admin reading an older API
   * replica mid-deploy, or a board snapshot the read cache persisted from the
   * previous build and re-parses on restore.
   */
  type: TaskTypeSummarySchema.nullable().default(null),
  runId: RunIdSchema.nullable(),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  dueDate: TimestampSchema.nullable(),
  archivedAt: TimestampSchema.nullable(),
  title: z.string().nullable(),
  purpose: z.string().nullable(),
  detail: z.string().nullable(),
  assigneeUserId: UserIdSchema.nullable(),
  assigneeAgentId: AgentIdSchema.nullable(),
  assigneeName: z.string().nullable(),
  ownerUserId: UserIdSchema.nullable(),
  ownerName: z.string().nullable(),
  createdByUserId: UserIdSchema.nullable(),
  /** The ticket's labels, in name order. */
  labels: z.array(TaskLabelSummarySchema),
  /** Comments not deleted. */
  commentCount: z.number().int().nonnegative(),
  /** Files linked to the ticket (`Attachment.taskId`), comment files included. */
  attachmentCount: z.number().int().nonnegative(),
  /**
   * Whether the viewer this record was mapped for may change the ticket —
   * decided server-side from the same rule the task routes gate on, so a
   * client never guesses from a role.
   */
  viewerCanEdit: z.boolean(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type TaskRecord = z.infer<typeof TaskRecordSchema>

/** A board read's server-resolved placement, shared with browser snapshot validation. */
export const BoardTaskRecordSchema = TaskRecordSchema.extend({
  columnId: z.string().uuid().nullable(),
  position: z.number().int().nullable(),
})
export type BoardTaskRecord = z.infer<typeof BoardTaskRecordSchema>

export const BoardTasksResponseSchema = z.object({
  tasks: BoardTaskRecordSchema.array(),
  /** True when only the most recently updated cards fit the read limit. */
  truncated: z.boolean(),
})
export type BoardTasksResponse = z.infer<typeof BoardTasksResponseSchema>

/**
 * An entitled task plus the board placement the server resolved for it.
 *
 * A task's `boardId` is only an ownership pointer: `null` means the project's
 * default board, and a pin can be stale after a lifecycle change. Deep links
 * therefore use this projection instead of trying to reproduce
 * `resolveBoardPlacement` in the client.
 */
export const TaskDetailRecordSchema = TaskRecordSchema.extend({
  boardPlacement: z.object({
    boardId: z.string().uuid(),
    columnId: z.string().uuid().nullable(),
    position: z.number().int().nullable(),
  }).nullable(),
})
export type TaskDetailRecord = z.infer<typeof TaskDetailRecordSchema>
