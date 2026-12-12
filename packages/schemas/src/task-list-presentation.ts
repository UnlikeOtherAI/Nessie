import { z } from 'zod'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/executor-protocol/messaging'

/**
 * A list of tickets on a message, so an agent's answer about a board can be
 * the board's own rows instead of a paragraph of titles.
 *
 * The one-ticket `taskPresentation` pointer's rules, for several tickets: the
 * message carries **ids**, never titles, priorities or a rendered row. Each
 * reader's card reads the tickets back through the ordinary viewer-scoped task
 * list (`GET /api/v1/tasks?ids=`), so the list is live — a ticket moved, renamed
 * or reprioritised after the message was written shows as it is now — and a
 * ticket in it grants nobody access: a reader who may not see one simply does
 * not get its row.
 *
 * **Server-written only.** `ticket_list` and `ticket_search` write it with
 * `present: true`, from the rows the call just read, in the order it read
 * them; a model never supplies the ids, so the card can never show a ticket
 * the tool did not find. Deliberately not an `AgentCard` for the same reason
 * the search card is not one: nothing is pressed and nothing resolves.
 *
 * Standard: docs/standards/agent-cards.md → "A ticket list is the fourth
 * presentational pointer".
 */
export const TASK_LIST_PRESENTATION_SCHEMA_VERSION = 1

/** As many tickets as one `ticket_list` read returns (`listProjectTasks`' take). */
export const TASK_LIST_PRESENTATION_MAX_TASKS = 200

/** Rows a card shows at once; more than this pages. */
export const TASK_LIST_PRESENTATION_PAGE_SIZE = 10

export const TaskListPresentationSchema = z
  .object({
    schemaVersion: z.literal(TASK_LIST_PRESENTATION_SCHEMA_VERSION),
    taskIds: z
      .string()
      .uuid()
      .array()
      .min(1)
      .max(TASK_LIST_PRESENTATION_MAX_TASKS)
      .refine((ids) => new Set(ids).size === ids.length, 'Ticket ids must be unique'),
  })
  .strict()
export type TaskListPresentation = z.infer<typeof TaskListPresentationSchema>

export const TicketReferenceIntentSchema = z.object({
  messageId: z.string().uuid(),
  action: z.enum(['explain', 'compare', 'send']),
  taskIds: TaskListPresentationSchema.shape.taskIds,
}).strict().refine(value => value.action === 'send'
  || (value.action === 'explain' ? value.taskIds.length === 1 : value.taskIds.length >= 2),
  'Select one ticket to explain or at least two to compare')
export type TicketReferenceIntent = z.infer<typeof TicketReferenceIntentSchema>

export const readTicketReference = (metadata: unknown): TicketReferenceIntent | undefined => {
  if (!metadata || typeof metadata !== 'object' || !('ticketReference' in metadata)
    || !('authorship' in metadata) || metadata.authorship !== PERSON_MESSAGE_AUTHORSHIP) return undefined
  const parsed = TicketReferenceIntentSchema.safeParse(metadata.ticketReference)
  return parsed.success ? parsed.data : undefined
}

export const TaskListPresentationMessageMetadataSchema = z
  .object({ taskListPresentation: TaskListPresentationSchema })
  .strict()

/**
 * Read a ticket list off a message's metadata, or nothing.
 *
 * Safe-parse, never throw: message metadata is a `Json` column older than this
 * schema, and a malformed or foreign shape must render nothing rather than
 * break the feed.
 */
export const readTaskListPresentation = (metadata: unknown): TaskListPresentation | null => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const candidate = (metadata as { taskListPresentation?: unknown }).taskListPresentation
  if (candidate === undefined) return null
  const parsed = TaskListPresentationSchema.safeParse(candidate)
  return parsed.success ? parsed.data : null
}

/**
 * The one-ticket `taskPresentation` pointer: `{schemaVersion: 1, taskId}`, and
 * `changes` on the pointer a status change wrote. It is only read here, for
 * the messages that already carry it; nothing writes it now.
 */
export const TaskPresentationSchema = z
  .object({ schemaVersion: z.literal(1), taskId: z.string().uuid() })
  .passthrough()

export const readTaskPresentation = (metadata: unknown): { taskId: string } | null => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const candidate = (metadata as { taskPresentation?: unknown }).taskPresentation
  if (candidate === undefined) return null
  const parsed = TaskPresentationSchema.safeParse(candidate)
  return parsed.success ? { taskId: parsed.data.taskId } : null
}

/**
 * Every ticket a message presents: the list a tool posted
 * (`taskListPresentation.taskIds`) and the one-ticket pointer
 * (`taskPresentation.taskId`), each once, in the order first named; null for a
 * message that presents none. The one place that says which metadata keys mean
 * "this message presents a ticket": the projection into `entity_links`, its
 * backfill and the reader's live check all go through it.
 */
export const presentedTicketIdsOf = (metadata: unknown): string[] | null => {
  const pointer = readTaskPresentation(metadata)
  const ids = [...(readTaskListPresentation(metadata)?.taskIds ?? []), ...(pointer ? [pointer.taskId] : [])]
  return ids.length === 0 ? null : [...new Set(ids)]
}

/** The metadata keys `presentedTicketIdsOf` reads, for a query that asks whether a message presents anything. */
export const MESSAGE_PRESENTATION_KEYS = ['taskListPresentation', 'taskPresentation'] as const
