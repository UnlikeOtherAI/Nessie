import { LiveVerificationStateSchema } from './live-verification.js'
import { z } from 'zod'
import { TriageState } from './internal-events/clients-support-triage.js'
import { ClientTaskReferenceSchema } from './client-tasks.js'

import {
  AgentIdSchema,
  OrganizationIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  TaskIdSchema,
  UserIdSchema,
} from '@nessie/executor-protocol/ids'
import { TaskExternalLinkRecordSchema } from './board-sources.js'
import { TaskStatusSchema } from './lifecycle.js'
import { TaskLabelSummarySchema } from './task-labels.js'
import { TaskTypeSummarySchema } from './task-types.js'
import { TaskDependencyTicketSchema } from './task-dependencies.js'
import { TaskEvalProgressSchema } from './task-evals.js'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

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
  /**
   * Its number in its project and the key people say, `ERP-42`; null without a
   * project. Null defaults keep a record from an older replica or a persisted
   * board snapshot parsing.
   */
  number: z.number().int().positive().nullable().default(null),
  key: z.string().nullable().default(null),
  /** The board this task lives on; null ⇒ the project's default board. */
  boardId: z.string().uuid().nullable(),
  iterationId: z.string().uuid().nullable(),
  storyPoints: z.number().int().nullable(),
  fieldValues: z.record(z.string().uuid(), z.unknown()),
  externalLink: TaskExternalLinkRecordSchema.nullable(),
  agentId: AgentIdSchema.nullable(),
  /**
   * The epic this ticket is in. Projected only when it names an epic-role
   * ticket of this ticket's own board that the viewer may read; anything else
   * reads as null, so an id never confirms a ticket exists.
   */
  parentTaskId: TaskIdSchema.nullable(),
  /** Durable order inside the epic; omitted by older cached records. Unordered children follow ordered ones. */
  parentPosition: z.number().int().nonnegative().nullable().optional(),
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
  clientReference: ClientTaskReferenceSchema.nullable().default(null),
  remindAt: TimestampSchema.nullable().default(null),
  archivedAt: TimestampSchema.nullable(),
  title: z.string().nullable(),
  purpose: z.string().nullable(),
  detail: z.string().nullable(),
  assigneeUserId: UserIdSchema.nullable(),
  assigneeAgentId: AgentIdSchema.nullable(),
  assigneeName: z.string().nullable(),
  /** The public assignee is the owner of a private worker, rather than the worker's identity. */
  assigneeDelegated: z.boolean().optional(),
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
   * How many of the ticket's evals are ticked; null when it has none. Defaults
   * to null so a record from an older replica or a persisted board snapshot
   * still parses — as a ticket with no evals.
   */
  liveVerificationState: LiveVerificationStateSchema.optional(),
  evalProgress: TaskEvalProgressSchema.nullable().default(null),
  /**
   * Whether the viewer this record was mapped for may change the ticket —
   * decided server-side from the same rule the task routes gate on, so a
   * client never guesses from a role.
   */
  viewerCanEdit: z.boolean(),
  /** Present on viewer-scoped lists that support revision-checked priority edits. */
  viewerCanSetPriority: z.boolean().optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type TaskRecord = z.infer<typeof TaskRecordSchema>

/** The dependency picker asks for the same column as the linked ticket.
 * Unrequested or older responses have no placement fields. */
export const TaskSearchRecordSchema = TaskRecordSchema.extend({
  columnName: TaskDependencyTicketSchema.shape.columnName.optional(),
  columnSystemNameKey: TaskDependencyTicketSchema.shape.columnSystemNameKey.optional(),
})
export type TaskSearchRecord = z.infer<typeof TaskSearchRecordSchema>

/** A board read's server-resolved placement, shared with browser snapshot validation. */
export const BoardTaskRecordSchema = TaskRecordSchema.extend({
  columnId: z.string().uuid().nullable(),
  position: z.number().int().nullable(),
  /**
   * How many unfinished tickets this one waits for, counting only those the
   * viewer may read. Defaults to 0 for older replicas and board snapshots.
   */
  openDependencyCount: z.number().int().nonnegative().default(0),
})
export type BoardTaskRecord = z.infer<typeof BoardTaskRecordSchema>

/**
 * How far along an epic is, counted over the tickets the viewer may read:
 * `total` leaves out cancelled ones, `done` counts status `done`. An archived
 * done ticket still counts as done — Archive done must not make an epic look
 * less finished than it is.
 */
export const EpicProgressSchema = z.object({
  total: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
})
export type EpicProgress = z.infer<typeof EpicProgressSchema>

/**
 * An epic as a reader of its board, or of one of its tickets, sees it: what a
 * child's card names, what the List view draws above the epic's tickets even
 * when the board read itself left the epic out (a scrum board's sprint, the
 * read cap), and how far along it is. Only ever a readable epic-role ticket of
 * the board it is read for (`listEpicSummaries`).
 */
export const EpicSummarySchema = z.object({
  id: TaskIdSchema,
  /** What to call it: its title, else its excerpt; null when it has neither. */
  title: z.string().nullable(),
  type: TaskTypeSummarySchema,
  status: TaskStatusSchema,
  archivedAt: TimestampSchema.nullable(),
  /** Its column on the board it was read for; null when archived or in none. */
  columnId: z.string().uuid().nullable(),
  progress: EpicProgressSchema,
})
export type EpicSummary = z.infer<typeof EpicSummarySchema>

export const BoardTasksResponseSchema = z.object({
  tasks: BoardTaskRecordSchema.array(),
  /** True when only the most recently updated cards fit the read limit. */
  truncated: z.boolean(),
  /**
   * Every epic that is among `tasks` or is the epic of one of them, as the
   * viewer may read it. A card's `parentTaskId` names one of these or is null.
   * Defaults to empty so a read from an older replica, or a board snapshot the
   * read cache persisted from the previous build, still parses — as a board
   * with no epics.
   */
  epics: EpicSummarySchema.array().default([]),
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
/** On a ticket: the Clients conversation it came from, and whether this reader may open it. */
export const TaskClientConversationSchema = z.object({
  conversationId: z.string().uuid(),
  readable: z.boolean(),
}).strict()
export type TaskClientConversation = z.infer<typeof TaskClientConversationSchema>

export const TaskDetailRecordSchema = TaskRecordSchema.extend({
  boardPlacement: z.object({
    boardId: z.string().uuid(),
    columnId: z.string().uuid().nullable(),
    position: z.number().int().nullable(),
  }).nullable(),
  /**
   * The epic this ticket is in, when the viewer may read it — otherwise null,
   * the same answer as "in no epic", so an id never confirms a ticket exists.
   * Null defaults keep an older replica's detail parsing mid-deploy.
   */
  parent: EpicSummarySchema.nullable().default(null),
  /** For an epic: how far along its tickets are, as the viewer may read them. */
  progress: EpicProgressSchema.nullable().default(null),
  /** What this ticket waits for and what waits for it, as the viewer may read them. */
  dependencies: TaskDependencyTicketSchema.array().default([]),
  blocking: TaskDependencyTicketSchema.array().default([]),
  /** Support shows only conversations this reader can open and counts the rest. */
  supportSources: z.object({
    sources: z.array(z.object({ conversationId: z.string().uuid(), channel: z.string(),
      summaries: z.array(z.string()).optional() }).strict()),
    restricted: z.number().int().nonnegative(),
    triage: TriageState,
  }).strict().optional(),
  clientConversation: TaskClientConversationSchema.nullable().default(null),
})
export type TaskDetailRecord = z.infer<typeof TaskDetailRecordSchema>
