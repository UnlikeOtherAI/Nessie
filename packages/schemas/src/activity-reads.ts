import { TicketWorkHistoryEntrySchema } from './ticket-work-view.js'
import { z } from 'zod'
import { AgentIdSchema, UserIdSchema } from '@nessie/executor-protocol/ids'
import { DelegatedTicketOwnerSchema } from './delegated-ticket.js'
import { TaskStatusSchema } from './lifecycle.js'
import { TaskPrioritySchema } from './task-records.js'

/**
 * History reads (docs/standards/history-reads.md): what changed on one thing,
 * newest first, read from the owner's own journal. A ticket's is its
 * `TaskEvent` rows and a document's is its versions with the Documents change
 * journal; there is no shared event log, so each read states what it can
 * answer and for how long.
 *
 * Three rules hold on every surface that calls one:
 *
 * - The thing is admitted first. A missing, unreadable or another team's
 *   ticket or page answers as missing, before a journal row is read.
 * - A reader sees only events about things they may read now. A change that
 *   names something else (a column, a label, an assignee…) resolves that name
 *   under the reader's current authority; the first change whose name is gone
 *   or is not theirs to read ends the page (`end: 'unavailable'`). It is not
 *   returned, it takes no slot, and nothing older is either: a list with a
 *   hole in it reads as complete.
 * - Retention and truncation are reported. `more` promises a further page,
 *   `end` says how this one ended, and `retention` says how far back the
 *   journal answers at all.
 */

export const ACTIVITY_PAGE_SIZE = 20
export const ACTIVITY_MAX_PAGE_SIZE = 50

export const ActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(ACTIVITY_MAX_PAGE_SIZE).default(ACTIVITY_PAGE_SIZE),
  before: z.string().max(80).optional(),
})
export type ActivityQuery = z.infer<typeof ActivityQuerySchema>

/**
 * Who made a change. People and agents are ids only, as a ticket comment's
 * author is; the client resolves names and pictures. A private agent is
 * attributed to its owner, never named itself, and an author that can no
 * longer be expressed is `unavailable` rather than shown as nobody's.
 */
export const ActivityActorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user'), userId: UserIdSchema }),
  z.object({ kind: z.literal('agent'), agentId: AgentIdSchema, name: z.string().optional() }),
  z.object({ kind: z.literal('delegated'), owner: DelegatedTicketOwnerSchema }).strict(),
  /** A connected board's sync made the change. */
  z.object({ kind: z.literal('source') }).strict(),
  /** The platform made the change; nobody authored it. */
  z.object({ kind: z.literal('system') }).strict(),
  z.object({ kind: z.literal('unavailable') }).strict(),
])
export type ActivityActor = z.infer<typeof ActivityActorSchema>

/**
 * What a change names. A thing with an `id` was resolved when the page was
 * read, so its `name` is what it is called now and only appears when the
 * reader may still read it. `status`, `priority` and `date` are values the
 * event recorded, not things.
 */
export const ActivityRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('column'), id: z.string().uuid(), name: z.string() }).strict(),
  z.object({ kind: z.literal('label'), id: z.string().uuid(), name: z.string() }).strict(),
  z.object({ kind: z.literal('type'), id: z.string().uuid(), name: z.string() }).strict(),
  z.object({ kind: z.literal('epic'), id: z.string().uuid(), name: z.string() }).strict(),
  z.object({ kind: z.literal('file'), id: z.string().uuid(), name: z.string() }).strict(),
  z.object({ kind: z.literal('user'), userId: UserIdSchema }),
  z.object({ kind: z.literal('agent'), agentId: AgentIdSchema }),
  z.object({ kind: z.literal('delegated'), owner: DelegatedTicketOwnerSchema }).strict(),
  z.object({ kind: z.literal('status'), value: TaskStatusSchema }).strict(),
  z.object({ kind: z.literal('priority'), value: TaskPrioritySchema }).strict(),
  z.object({ kind: z.literal('date'), value: z.string() }).strict(),
])
export type ActivityRef = z.infer<typeof ActivityRefSchema>

/**
 * The changes a ticket's history lists, as the reader sees them. Each is one
 * `TaskEvent` type in `packages/team-admin/src/ticket-history-events.ts`;
 * a run's own lifecycle rows (`run.*`), agent work and coding sessions keep
 * their own readers and are not ticket activity.
 */
export const TICKET_ACTIVITY_KINDS = [
  'created', 'moved', 'status_changed', 'priority_changed', 'type_changed', 'epic_changed',
  'assigned', 'unassigned', 'labels_changed', 'description_edited',
  'comment_added', 'comment_edited', 'comment_deleted', 'file_added', 'file_removed',
  'checklist_updated', 'evals_updated', 'dependencies_changed', 'schedule_changed', 'repository_feedback', 'repository_feedback_sent',
  'repository_feedback_unverified', 'repository_feedback_partial',
] as const
export const TicketActivityKindSchema = z.enum(TICKET_ACTIVITY_KINDS)
export type TicketActivityKind = z.infer<typeof TicketActivityKindSchema>

/** One change to a ticket. `from` and `to` are null when the kind has no such side. */
export const TicketActivityEntrySchema = z.object({
  id: z.string().uuid(),
  at: z.string().datetime(),
  kind: TicketActivityKindSchema.or(z.literal('work')),
  // The chat timeline requests these separately from the ordinary activity journal.
  work: TicketWorkHistoryEntrySchema.optional(),
  comment: z.string().optional(),
  actor: ActivityActorSchema,
  from: ActivityRefSchema.nullable(),
  to: ActivityRefSchema.nullable(),
  added: z.array(ActivityRefSchema),
  removed: z.array(ActivityRefSchema),
}).strict()
export type TicketActivityEntry = z.infer<typeof TicketActivityEntrySchema>

/** A position in a ticket's newest-first history: the time and id of the last change shown. */
export const TicketActivityCursorSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
)

/**
 * How a page ended:
 *
 * - `page`: the limit cut it, and `more` says an older admitted change follows.
 * - `history`: the journal has nothing older. For a ticket that is its
 *   creation; for a document it may be the retention window (`retention`).
 * - `unavailable`: a change names something the reader may not see now or
 *   that no longer exists. It and everything older are withheld, and the
 *   reader is told that much — never which of the two it was.
 */
export const ActivityPageEndSchema = z.enum(['page', 'history', 'unavailable'])
export type ActivityPageEnd = z.infer<typeof ActivityPageEndSchema>

/**
 * How far back the journal answers. `with_thing` keeps every row for as long
 * as the thing exists. `since` keeps nothing before `at`: a date that follows
 * from the clock alone, so saying so discloses nothing.
 */
export const ActivityRetentionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('with_thing') }).strict(),
  z.object({ kind: z.literal('since'), at: z.string().datetime() }).strict(),
])
export type ActivityRetention = z.infer<typeof ActivityRetentionSchema>

const pageShape = <E extends z.ZodTypeAny, C extends z.ZodTypeAny>(entry: E, cursor: C) => z.object({
  entries: z.array(entry),
  more: z.boolean(),
  next: cursor.nullable(),
  end: ActivityPageEndSchema,
  retention: ActivityRetentionSchema,
}).strict()

export const TicketActivityPageSchema = pageShape(TicketActivityEntrySchema, TicketActivityCursorSchema)
export type TicketActivityPage = z.infer<typeof TicketActivityPageSchema>

export const TicketActivityParamsSchema = z.object({ taskId: z.string().uuid() })
export const TicketActivityQuerySchema = ActivityQuerySchema.extend({
  before: TicketActivityCursorSchema.optional(),
})
export type TicketActivityQuery = z.infer<typeof TicketActivityQuerySchema>

/**
 * The changes a document's history lists. `created` and `version_saved` come
 * from the page and its versions and are kept as long as the document exists;
 * the rest come from the Documents change journal, which is pruned
 * (`FOLDER_SYNC_RETENTION_DAYS.journal`).
 */
export const DOCUMENT_ACTIVITY_KINDS = [
  'created', 'version_saved', 'renamed', 'moved', 'archived', 'restored', 'published',
] as const
export const DocumentActivityKindSchema = z.enum(DOCUMENT_ACTIVITY_KINDS)
export type DocumentActivityKind = z.infer<typeof DocumentActivityKindSchema>

export const DocumentActivityEntrySchema = z.object({
  /** `page`, `v<version id>` or `j<journal seq>`: unique across the page's two sources. */
  id: z.string(),
  at: z.string().datetime(),
  kind: DocumentActivityKindSchema,
  actor: ActivityActorSchema,
  /** The version a `version_saved` change made; null for every other kind. */
  versionNumber: z.number().int().positive().nullable(),
  /** What the author called the save (`changeComment`); at most 200 characters. */
  note: z.string().max(200).nullable(),
}).strict()
export type DocumentActivityEntry = z.infer<typeof DocumentActivityEntrySchema>

/**
 * A position in a document's newest-first history. It names the source too,
 * because a version and a journal row can share a time: `v` is the version
 * number and `j` the journal `seq`.
 */
export const DocumentActivityCursorSchema = z.string().regex(
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z_[vj]\d{1,19}$/,
)

export const DocumentActivityPageSchema = pageShape(DocumentActivityEntrySchema, DocumentActivityCursorSchema)
export type DocumentActivityPage = z.infer<typeof DocumentActivityPageSchema>

export const DocumentActivityParamsSchema = z.object({ pageId: z.string().uuid() })
export const DocumentActivityQuerySchema = ActivityQuerySchema.extend({
  before: DocumentActivityCursorSchema.optional(),
})
export type DocumentActivityQuery = z.infer<typeof DocumentActivityQuerySchema>
