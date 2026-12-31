import { z } from 'zod'

import { TicketSessionQuestionIdSchema, TicketWorkStateReasonSchema, TicketWorkWakeReasonSchema } from './ticket-work.js'

/**
 * What a ticket's work thread carries beside ordinary messages
 * (docs/standards/ticket-work.md → "The work thread"). Each is a key of
 * `Message.metadata` the platform stamps from structural facts, never from a
 * client body, so no request can forge one.
 */
const uuid = z.string().uuid()

/**
 * A person's own message in a work thread. It starts no ordinary run: it wakes
 * the thread's work record as a `thread_message` follow, and a `ticket.work`
 * run's conversation admits it beside the agent's own replies. Only people
 * who can edit the ticket's board may post there, so every stamped message is
 * a board editor's.
 */
export const TICKET_WORK_STEER_METADATA_KEY = 'ticketWorkSteer'

/**
 * `Message.metadata.ticketWorkEvent`: one compact row in the work thread for
 * each thing that happened to the work — why the agent was woken, or why the
 * platform stopped it. It is a `system` message the thread feed admits as an
 * event row; its `summary` is all it shows, and it never repeats ticket text,
 * because the channel can be wider than the project the ticket belongs to.
 */
/** Which coding session's turn a wake told of (T5): what withdraws the wake once the agent read that turn itself. */
const SessionTurnSchema = z.object({
  sessionId: uuid, turn: z.number().int().nonnegative(), questionId: TicketSessionQuestionIdSchema.optional(),
}).strict()

export const TicketWorkThreadEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('woken'),
    workId: uuid,
    reason: TicketWorkWakeReasonSchema,
    summary: z.string().min(1),
    session: SessionTurnSchema.optional(),
  }).strict(),
  z.object({
    kind: z.literal('stopped'),
    workId: uuid,
    reason: TicketWorkStateReasonSchema,
    summary: z.string().min(1),
  }).strict(),
  // A document trigger woke its agent in a document's own review thread
  // (docs/standards/document-triggers.md): no work record, the same row.
  z.object({
    kind: z.literal('document_woken'),
    triggerId: uuid,
    reason: z.literal('document_changed'),
    summary: z.string().min(1),
  }).strict(),
  // A person cancelled the agent's pending reminder on the ticket's chip: the
  // summary names who, so the thread says why the agent was not woken.
  z.object({
    kind: z.literal('reminder_cancelled'),
    workId: uuid,
    reminderId: uuid,
    summary: z.string().min(1),
  }).strict(),
])
export type TicketWorkThreadEvent = z.infer<typeof TicketWorkThreadEventSchema>

/**
 * `Message.metadata.ticketWorkStarted`: the agent's acknowledgement, in the
 * direct conversation of the person whose assignment or move started its
 * ticket work, that the work started (docs/standards/ticket-work.md →
 * "Started-work acknowledgement"). The worker posts it as the agent's own
 * `assistant` message, never from model text, so the agent later reads it as
 * something it said. It points at the work and its ticket and holds no ticket
 * text: the card reads both back for the viewer as they are now. The message
 * text is its plain twin for the agent, search and clients without the card.
 */
export const TICKET_WORK_STARTED_METADATA_KEY = 'ticketWorkStarted'

export const TicketWorkStartedSchema = z.object({
  schemaVersion: z.literal(1),
  workId: uuid,
  taskId: uuid,
}).strict()
export type TicketWorkStarted = z.infer<typeof TicketWorkStartedSchema>

// A ticket discussed outside a work assignment has no workspace or steering authority.
export const TicketProgressPointerSchema = z.object({ schemaVersion: z.literal(2), taskId: uuid }).strict()
export const readTicketProgress = (metadata: unknown) => {
  if (!metadata || typeof metadata !== 'object') return null
  const value = (metadata as Record<string, unknown>)[TICKET_WORK_STARTED_METADATA_KEY]
  return TicketProgressPointerSchema.safeParse(value).data ?? readTicketWorkStarted(metadata)
}

/** The acknowledgement a message's metadata carries, or null for any other message. */
export const readTicketWorkStarted = (metadata: unknown): TicketWorkStarted | null => {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>)[TICKET_WORK_STARTED_METADATA_KEY]
  const parsed = TicketWorkStartedSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** How each kind of row reads in the thread: "Woken: …", "Stopped: …". */
export const TICKET_WORK_THREAD_EVENT_LABELS = {
  woken: 'Woken',
  stopped: 'Stopped',
  // A document review woke the agent: it reads as a wake.
  document_woken: 'Woken',
  reminder_cancelled: 'Reminder cancelled',
} as const satisfies Record<TicketWorkThreadEvent['kind'], string>

/**
 * `Message.metadata.ticketWorkKickoff` on a `ticket.work` kickoff: the events
 * it tells the agent about, in order. A wake for a record whose kickoff is
 * still pending folds into it — its event is appended here and the kickoff is
 * rebuilt from the record — so one run hears about every change since the
 * last, and counts once against the trigger's wake limit.
 */
export const TicketWorkKickoffEventSchema = z.object({
  reason: TicketWorkWakeReasonSchema,
  at: z.string().datetime(),
  /** The event as the kickoff tells it: one line, then any quoted text. */
  text: z.string().min(1),
  /**
   * The `TaskEvent` or thread message it tells of, and who wrote it (a
   * `TaskEvent.by`): what a `coding_session_send` in its run is audited as
   * forwarding, so a merge traces back to the member who asked for it.
   */
  source: z.object({ kind: z.enum(['task_event', 'thread_message']), id: uuid }).strict().optional(),
  by: z.string().min(1).max(200).optional(),
  /**
   * A coding session's turn end (T5): the session, its turn and the delivery
   * that woke for it. A wait or review of the agent's own that sees that turn
   * end while this kickoff is still pending withdraws the event — and the
   * whole kickoff, its wake refunded, when nothing else is left in it.
   */
  session: SessionTurnSchema.extend({ deliveryId: uuid }).strict().optional(),
  /**
   * Whether this event may still wake an ended (`done`/`cancelled`) ticket work
   * record (`machineLess: true`, i.e., an explicit `end` wake). Live-only
   * events (`false`, or omitted on non-`ticket_moved` events) are withdrawn if
   * the record ends before the kickoff drains or starts.
   */
  allowsEndedWork: z.boolean().optional(),
}).strict()
export type TicketWorkKickoffEvent = z.infer<typeof TicketWorkKickoffEventSchema>

/**
 * Whether a kickoff event remains eligible after its ticket work ends.
 * Preserves legacy pre-deploy `ticket_moved` events (`allowsEndedWork === undefined`)
 * while withdrawing live-only moves (`allowsEndedWork === false`) and all other
 * non-end wake reasons (`reminder`, `t3_request`, `repository_feedback`, etc.).
 */
export const kickoffEventAllowsEndedWork = (
  event: Pick<TicketWorkKickoffEvent, 'reason' | 'allowsEndedWork'>,
): boolean => event.allowsEndedWork === true
  || (event.reason === 'ticket_moved' && event.allowsEndedWork === undefined)

export const TicketWorkKickoffMetadataSchema = z.object({
  workId: uuid,
  events: z.array(TicketWorkKickoffEventSchema).min(1),
  /**
   * The wake this kickoff counted as. The kickoff is rendered again when its
   * run starts, from the record as it is then, and a later wake may already
   * have counted the next one.
   */
  wakeNumber: z.number().int().positive().optional(),
  /**
   * The ticket's description as this kickoff left the agent knowing it: set
   * by a kickoff that starts the work or tells it of a description change, so
   * the next change is shown as a line diff against what the agent last saw
   * rather than as the whole text again. It lives only on the kickoff — a
   * hidden `system` message of the work thread, which already quotes a
   * changed description — never in the ticket's history. `text` is null for
   * a ticket with no description.
   */
  detailSeen: z.object({ text: z.string().nullable() }).strict().optional(),
}).strict()
export type TicketWorkKickoffMetadata = z.infer<typeof TicketWorkKickoffMetadataSchema>

export const ticketKickoffReasons = (events: readonly TicketWorkKickoffEvent[]): string[] => {
  const describe = (event: TicketWorkKickoffEvent) => event.reason === 'build_observed'
    ? 'Continue this ticket using the information you can access.' : `${event.reason}: ${event.text}`
  if (events.length === 1) {
    const [event] = events
    return ['## Why you were woken', describe(event!)]
  }
  return [
    '## Why you were woken',
    `Since your last run, in order (${events.length} changes):`,
    ...events.map((event, index) => `${index + 1}. ${describe(event)}`),
  ]
}
