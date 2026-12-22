import type { Prisma } from '@prisma/client'
import { TaskPrioritySchema, TaskStatusSchema, type ActivityRef, type TicketActivityKind } from '@nessie/schemas'

/**
 * Which `TaskEvent` rows are a ticket's history, and what each one names
 * (docs/standards/history-reads.md). A closed table: one journal type makes
 * one kind of change, and every id it names is declared here as a link the
 * reader must still be able to read. The journal also holds a run's own
 * lifecycle (`run.*`), agent work and coding sessions; those keep their own
 * readers (`ticket-work-view.ts`, the Dev section) and are not listed.
 *
 * A payload is read leniently. A side that is absent or null names nothing,
 * so a row an older build wrote still lists. An id that is present but is not
 * an id cannot be resolved, so the row is `UNSTATEABLE`: the reader treats it
 * as a change whose name is gone.
 */
const KINDS = {
  assigned: 'assigned', attachment_added: 'file_added', attachment_removed: 'file_removed',
  checklist_updated: 'checklist_updated', evals_updated: 'evals_updated',
  dependencies_changed: 'dependencies_changed',
  column_entered: 'moved', comment_added: 'comment_added',
  comment_deleted: 'comment_deleted', comment_edited: 'comment_edited', created: 'created',
  repository_feedback: 'repository_feedback', repository_feedback_sent: 'repository_feedback_sent',
  repository_feedback_unverified: 'repository_feedback_unverified',
  detail_edited: 'description_edited', labels_changed: 'labels_changed', parent_changed: 'epic_changed',
  priority_changed: 'priority_changed', schedule_changed: 'schedule_changed', status_changed: 'status_changed',
  type_changed: 'type_changed', unassigned: 'unassigned',
} as const satisfies Record<string, TicketActivityKind>

/** Every journal type the history lists, for the query's `eventType` filter. */
export const TICKET_HISTORY_EVENT_TYPES: string[] = Object.keys(KINDS)
const feedbackEvents = ['repository_feedback', 'repository_feedback_sent', 'repository_feedback_unverified']

/** The journal follows a moved ticket. Repository activity stays with the
 * project and team that could read the repository when it was observed. */
export const repositoryFeedbackEventWhere = (projectId: string | null, teamId: string): Prisma.TaskEventWhereInput => ({
  OR: [
    { eventType: { notIn: feedbackEvents } },
    ...(projectId ? [{ AND: [
      { payload: { path: ['projectId'], equals: projectId } },
      { payload: { path: ['teamId'], equals: teamId } },
    ] }] : []),
  ],
})

export type HistoryLink =
  | { kind: 'column' | 'epic' | 'file' | 'label' | 'type'; id: string }
  | { kind: 'comment'; id: string }
  | { kind: 'user'; userId: string }
  | { kind: 'agent'; agentId: string }

/** One side of a change: a thing to resolve when the page is read, or a value the row recorded. */
export type HistorySlot = { link: HistoryLink } | { value: ActivityRef }

export type TicketHistoryDraft = {
  kind: TicketActivityKind
  /** The row's `by`: a user id, `agent:<id>`, `source:<id>`, or null when nobody authored it. */
  by: string | null
  from: HistorySlot | null
  to: HistorySlot | null
  added: HistorySlot[]
  removed: HistorySlot[]
  /** Named by the row and checked, but not shown: the comment a change is about. */
  hidden: HistoryLink[]
}

export type TicketHistoryRow =
  | { draft: TicketHistoryDraft }
  /** A listed type whose payload names something that cannot be read as an id. */
  | { draft: 'unstateable' }
  /** A row the history does not list. */
  | null

type Payload = Record<string, unknown>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BY = /^(agent:|source:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNSTATEABLE = Symbol('unstateable')

/** An optional id: absent or null names nothing. */
const id = (value: unknown): string | null => {
  if (value === undefined || value === null) return null
  if (typeof value === 'string' && UUID.test(value)) return value
  throw UNSTATEABLE
}

/** An id the row must carry. */
const requiredId = (value: unknown): string => {
  const found = id(value)
  if (found === null) throw UNSTATEABLE
  return found
}

const link = (kind: 'column' | 'epic' | 'file' | 'label' | 'type', value: unknown): HistorySlot | null => {
  const idValue = id(value)
  return idValue === null ? null : { link: { kind, id: idValue } }
}

const comment = (payload: Payload): HistoryLink[] => {
  const idValue = id(payload.commentId)
  return idValue === null ? [] : [{ kind: 'comment', id: idValue }]
}

const assignee = (payload: Payload): HistorySlot | null => {
  const user = id(payload.assigneeUserId)
  const agent = id(payload.assigneeAgentId)
  if (user !== null) return { link: { kind: 'user', userId: user } }
  if (agent !== null) return { link: { kind: 'agent', agentId: agent } }
  return null
}

const recorded =
  <K extends 'priority' | 'status'>(kind: K, schema: typeof TaskPrioritySchema | typeof TaskStatusSchema) =>
    (raw: unknown): HistorySlot | null => {
      const parsed = schema.safeParse(raw)
      return parsed.success ? { value: { kind, value: parsed.data } as ActivityRef } : null
    }

const priority = recorded('priority', TaskPrioritySchema)
const status = recorded('status', TaskStatusSchema)

/** The due date of a schedule side, as the day it names. */
const dueDate = (timing: unknown): HistorySlot | null => {
  const raw = typeof timing === 'object' && timing !== null ? (timing as Payload).dueDate : undefined
  if (typeof raw !== 'string' || Number.isNaN(Date.parse(raw))) return null
  return { value: { kind: 'date', value: raw.slice(0, 10) } }
}

type Sides = Pick<TicketHistoryDraft, 'added' | 'from' | 'removed' | 'to'>
const NO_SIDES: Sides = { added: [], from: null, removed: [], to: null }

/** A list of ids: absent or null is empty. */
const listOf =
  (kind: 'file' | 'label', value: unknown): HistorySlot[] => {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw UNSTATEABLE
    // An entry that is not an id cannot be resolved: the whole row is unstateable.
    return value.map((entry): HistorySlot => ({ link: { kind, id: requiredId(entry) } }))
  }

const sidesOf = (type: string, payload: Payload): Sides => {
  switch (type) {
    case 'column_entered':
      return { ...NO_SIDES, from: link('column', payload.fromColumnId), to: link('column', payload.toColumnId) }
    case 'status_changed':
      return { ...NO_SIDES, from: status(payload.from), to: status(payload.to) }
    case 'priority_changed':
      return { ...NO_SIDES, from: priority(payload.from), to: priority(payload.to) }
    case 'type_changed':
      return { ...NO_SIDES, from: link('type', payload.from), to: link('type', payload.to) }
    case 'parent_changed':
      return { ...NO_SIDES, from: link('epic', payload.from), to: link('epic', payload.to) }
    case 'assigned':
      return { ...NO_SIDES, to: assignee(payload) }
    case 'unassigned':
      return { ...NO_SIDES, from: assignee(payload) }
    case 'labels_changed':
      return { ...NO_SIDES, added: listOf('label', payload.added), removed: listOf('label', payload.removed) }
    case 'schedule_changed':
      return { ...NO_SIDES, from: dueDate(payload.from), to: dueDate(payload.to) }
    case 'attachment_added':
      return { ...NO_SIDES, added: listOf('file', payload.attachmentIds) }
    case 'attachment_removed':
      return { ...NO_SIDES, removed: [link('file', payload.attachmentId)].flatMap((slot) => slot ? [slot] : []) }
    default:
      return NO_SIDES
  }
}

/**
 * The change a journal row describes, or null for a row the history does not
 * list.
 */
export const ticketHistoryDraft = (eventType: string, payload: Prisma.JsonValue): TicketHistoryRow => {
  const kind = (KINDS as Record<string, TicketActivityKind | undefined>)[eventType]
  if (!kind) return null
  const source: Payload = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Payload : {}
  try {
    return { draft: { kind: kind === 'repository_feedback' && source.status === 'partial'
      ? 'repository_feedback_partial' : kind, ...sidesOf(eventType, source), hidden: comment(source),
      by: typeof source.by === 'string' && BY.test(source.by) ? source.by : null } }
  } catch (error) {
    if (error === UNSTATEABLE) return { draft: 'unstateable' }
    throw error
  }
}
