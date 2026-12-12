import {
  AgentIdSchema,
  ProjectIdSchema,
  ProjectRecordSchema,
  TaskAttachmentIdsSchema,
  TaskFieldValuesPatchSchema,
  TaskLabelIdsSchema,
  TaskDetailRecordSchema,
  TaskPrioritySchema,
  PaginationParamsSchema,
  TaskRecordSchema,
  TaskStatusSchema,
  UserIdSchema,
  type ProjectRecord,
  type TaskDetailRecord,
  type TaskPriority,
  type TaskRecord,
} from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema, SelectableVisibilitySchema } from '../../../platform/contracts.js'

// ─── Projects ─────────────────────────────────────────────────────────────

export { ProjectRecordSchema, SelectableVisibilitySchema, type ProjectRecord }

export const ProjectMemberRecordSchema = z.object({
  userId: UserIdSchema,
  displayName: z.string(),
  email: z.string(),
  role: z.string(),
})
export type ProjectMemberRecord = z.infer<typeof ProjectMemberRecordSchema>

/**
 * `POST /api/v1/tasks/projects`. Named rather than inline so the route, the
 * tests and the admin agree on one shape.
 */
export const CreateProjectBodySchema = z.object({
  name: NonEmptyStringSchema,
  teamId: z.string().uuid(),
  visibility: SelectableVisibilitySchema.optional(),
})
export type CreateProjectBody = z.infer<typeof CreateProjectBodySchema>

export const UpdateProjectBodySchema = z.object({
  name: NonEmptyStringSchema.optional(),
  // What the project is for. Readable by everybody in the organisation through
  // the project directory, so it is written by the project's own members.
  description: z.string().trim().max(500).nullable().optional(),
  avatarEmoji: z.string().trim().min(1).max(32).nullable().optional(),
  avatarAttachmentId: z.string().uuid().nullable().optional(),
  visibility: SelectableVisibilitySchema.optional(),
}).refine(
  (body) => body.name !== undefined
    || body.description !== undefined
    || body.avatarEmoji !== undefined
    || body.avatarAttachmentId !== undefined
    || body.visibility !== undefined,
  { message: 'At least one project field is required' },
)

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
  // An open epic of the board the ticket lands on; the new ticket is one of
  // its tickets. Absent is "in no epic".
  parentTaskId: z.string().uuid().optional(),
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
  // An epic of the ticket's home board; absent leaves it alone, `null` takes
  // the ticket out of its epic.
  parentTaskId: z.string().uuid().nullable().optional(),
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

/** A query-string id filter that can also ask for "none". */
const IdOrNoneSchema = z.union([z.literal('none'), z.string().uuid()])
/** A query-string flag: the literal words, never `Boolean('false')`. */
const QueryFlagSchema = z.enum(['true', 'false'])

/** The filters that narrow a search, so a request may name one instead of text. */
export const SEARCH_TASKS_NARROWING_FILTERS = ['boardId', 'typeId', 'isEpic', 'parentTaskId'] as const
/** Every filter: full-text only, so a semantic request naming one is refused. */
export const SEARCH_TASKS_FILTERS = [...SEARCH_TASKS_NARROWING_FILTERS, 'includeArchived'] as const

/**
 * A human's ticket lookup. Access is decided at the route, not by a UI scope.
 * The global search box sends text alone; an epic's ticket list and the
 * dialog's epic pickers send filters, with or without text — an epic's
 * tickets are `parentTaskId=<epic>&includeArchived=true`, the epic picker
 * `boardId=&isEpic=true`, *Add existing* `boardId=&isEpic=false&parentTaskId=none`.
 * A request that names neither text nor a filter is refused.
 */
export const SearchTasksQuerySchema = z.object({
  query: z.string().trim().min(2).max(200).optional(),
  mode: z.enum(['fulltext', 'semantic']).optional(),
  boardId: z.string().uuid().optional(),
  typeId: IdOrNoneSchema.optional(),
  isEpic: QueryFlagSchema.optional(),
  parentTaskId: IdOrNoneSchema.optional(),
  includeArchived: QueryFlagSchema.optional(),
}).merge(PaginationParamsSchema).superRefine((value, context) => {
  if (value.query !== undefined || SEARCH_TASKS_NARROWING_FILTERS.some((key) => value[key] !== undefined)) return
  context.addIssue({
    code: z.ZodIssueCode.custom,
    path: ['query'],
    message: 'Search for at least two characters, or name a filter.',
  })
})
export type SearchTasksQuery = z.infer<typeof SearchTasksQuerySchema>

const flag = (value: 'true' | 'false' | undefined): boolean | undefined =>
  value === undefined ? undefined : value === 'true'

/** The search's filters and page as the shared ticket search takes them. */
export const ticketSearchFiltersOf = (query: SearchTasksQuery) => ({
  cursor: query.cursor,
  direction: query.direction,
  limit: query.limit,
  text: query.query,
  boardId: query.boardId,
  typeId: query.typeId,
  isEpic: flag(query.isEpic),
  parentTaskId: query.parentTaskId,
  includeArchived: flag(query.includeArchived),
})

/**
 * `GET /api/v1/tasks?ids=` — exactly these tickets, comma-separated, as the viewer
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
