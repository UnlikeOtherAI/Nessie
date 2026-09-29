import {
  AgentIdSchema,
  ProjectIdSchema,
  TaskAttachmentIdsSchema,
  TaskFieldValuesPatchSchema,
  TaskLabelIdsSchema,
  TaskDetailRecordSchema,
  TaskPrioritySchema,
  PaginationParamsSchema,
  TaskRecordSchema,
  TaskStatusSchema,
  UserIdSchema,
  type TaskDetailRecord,
  type TaskPriority,
  type TaskRecord,
} from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema } from './shared.js'

// ─── Tasks (human work distribution) ──────────────────────────────────────
//
// The task record the admin renders directly lives in `@nessie/schemas`
// (`task-records.ts`) because the admin has no import path into `api/src`.
// Re-exported here so route modules keep one contract import.
export {
  TaskPrioritySchema,
  TaskDetailRecordSchema,
  TaskRecordSchema,
  type TaskDetailRecord,
  type TaskPriority,
  type TaskRecord,
}

export const CreateTaskBodySchema = z.object({
  title: NonEmptyStringSchema,
  purpose: z.string().optional(),
  detail: z.string().optional(),
  projectId: ProjectIdSchema.optional(),
  // The board the card lands on. Absent means the project's default board,
  // which is what every caller that has no board on screen wants.
  boardId: z.string().uuid().optional(),
  iterationId: z.string().uuid().optional(),
  storyPoints: z.number().int().min(0).optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: z.coerce.date().nullable().optional(),
  assigneeUserId: UserIdSchema.optional(),
  assigneeAgentId: AgentIdSchema.optional(),
  ownerUserId: UserIdSchema.optional(),
  // The ticket's labels (replace-set) and uploads the caller made that the
  // description references, linked on create.
  labelIds: TaskLabelIdsSchema.optional(),
  attachmentIds: TaskAttachmentIdsSchema.optional(),
  // A type of the board the ticket lands on (`TYPE_NOT_ON_BOARD` otherwise).
  // Absent is "No type".
  typeId: z.string().uuid().optional(),
})

export const UpdateTaskBodySchema = z.object({
  title: NonEmptyStringSchema.optional(),
  purpose: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: z.coerce.date().nullable().optional(),
  archivedAt: z.coerce.date().nullable().optional(),
  storyPoints: z.number().int().min(0).nullable().optional(),
  // A partial merge of custom field values; a key set to `null` clears it.
  fieldValues: TaskFieldValuesPatchSchema.optional(),
  // Replace-set of the ticket's labels; absent leaves them alone.
  labelIds: TaskLabelIdsSchema.optional(),
  // Uploads the caller made to link to the ticket (an edited description's
  // new inline images).
  attachmentIds: TaskAttachmentIdsSchema.optional(),
  // A type of the ticket's home board; absent leaves it alone, `null` clears it.
  typeId: z.string().uuid().nullable().optional(),
})

// Archive completed work from one explicit project, and — when the caller is a
// board's own Done column — one explicit board. A board action must never
// silently affect another board, or another project in the same organisation.
export const ArchiveDoneTasksBodySchema = z.object({
  projectId: ProjectIdSchema,
  boardId: z.string().uuid().optional(),
  olderThanDays: z.number().int().positive().nullable().optional(),
})

export const SetTaskIterationBodySchema = z.object({
  iterationId: z.string().uuid().nullable(),
})

// Assignment is to a person (assigneeUserId) or an agent (assigneeAgentId);
// the two are mutually exclusive. Both null/absent clears the assignment.
export const AssignTaskBodySchema = z.object({
  assigneeUserId: UserIdSchema.nullable().optional(),
  assigneeAgentId: AgentIdSchema.nullable().optional(),
})

/** A human's global ticket lookup. Access is decided at the route, not by a UI scope. */
export const SearchTasksQuerySchema = z.object({
  query: z.string().trim().min(2).max(200),
  mode: z.enum(['fulltext', 'semantic']).optional(),
}).merge(PaginationParamsSchema)

/**
 * `GET /api/tasks?ids=` — exactly these tickets, comma-separated, as the viewer
 * may read them. A chat ticket list reads back one page of its pointer this
 * way; a ticket the viewer may not read is left out, never refused as a whole.
 */
export const TASK_IDS_FILTER_MAX = 50
export const TaskIdsFilterSchema = z
  .string()
  .transform((value) => value.split(',').filter((id) => id.length > 0))
  .pipe(z.string().uuid().array().min(1).max(TASK_IDS_FILTER_MAX))

export const TransitionTaskBodySchema = z.object({
  status: TaskStatusSchema,
})

export const AssignableUserSchema = z.object({
  id: UserIdSchema,
  displayName: NonEmptyStringSchema,
})
export type AssignableUser = z.infer<typeof AssignableUserSchema>

export const MoveTaskBodySchema = z.object({
  columnId: z.string().uuid(),
  // Target index within the destination column (0 = top). Omitted = append.
  position: z.number().int().nonnegative().optional(),
})

// ─── Boards ───────────────────────────────────────────────────────────────
//
// Board shapes live in `@nessie/schemas` (`boards.ts`, `board-lifecycle.ts`)
// because the worker's ticket tools and the admin read them too. Re-exported
// here so route modules keep one contract import.

export {
  BOARD_TASK_LIMIT,
  BoardColumnRecordSchema,
  BoardFilterSchema,
  BoardRecordSchema,
  BoardStyleSchema,
  ColumnCategorySchema,
  CreateBoardBodySchema,
  CreateBoardColumnBodySchema,
  UpdateBoardBodySchema,
  UpdateBoardColumnBodySchema,
  type BoardColumnRecord,
  type BoardFilter,
  type BoardRecord,
  type BoardStyle,
  type ColumnCategory,
} from '@nessie/schemas'

export {
  CreateTaskFieldBodySchema,
  TaskFieldDefinitionRecordSchema,
  TaskFieldTypeSchema,
  UpdateTaskFieldBodySchema,
  type TaskFieldDefinitionRecord,
  type TaskFieldType,
} from '@nessie/schemas'

export { BoardTaskRecordSchema, type BoardTaskRecord } from '@nessie/schemas'

// ─── Iterations (scrum sprints) ───────────────────────────────────────────

export const IterationStatusSchema = z.enum(['planned', 'active', 'completed'])
export type IterationStatusValue = z.infer<typeof IterationStatusSchema>

export const IterationRecordSchema = z.object({
  id: z.string().uuid(),
  projectId: ProjectIdSchema,
  name: NonEmptyStringSchema,
  goal: z.string().nullable(),
  status: IterationStatusSchema,
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  capacity: z.number().int().nullable(),
  position: z.number().int(),
  completedAt: z.string().nullable(),
  taskCount: z.number().int(),
  pointsTotal: z.number().int(),
  pointsDone: z.number().int(),
})
export type IterationRecord = z.infer<typeof IterationRecordSchema>

export const CreateIterationBodySchema = z.object({
  name: NonEmptyStringSchema,
  goal: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  capacity: z.number().int().positive().optional(),
})

export const UpdateIterationBodySchema = z.object({
  name: NonEmptyStringSchema.optional(),
  goal: z.string().nullable().optional(),
  startDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(),
  capacity: z.number().int().positive().nullable().optional(),
  action: z.enum(['start', 'complete']).optional(),
})

export const ProjectInsightsRecordSchema = z.object({
  velocity: z
    .object({ iterationId: z.string().uuid(), name: z.string(), points: z.number() })
    .array(),
  burndown: z
    .object({
      iterationId: z.string().uuid(),
      name: z.string(),
      totalPoints: z.number(),
      days: z
        .object({ date: z.string(), remaining: z.number(), ideal: z.number() })
        .array(),
    })
    .nullable(),
})
export type ProjectInsightsRecord = z.infer<typeof ProjectInsightsRecordSchema>
