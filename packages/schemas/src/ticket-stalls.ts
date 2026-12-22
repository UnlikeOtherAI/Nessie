import { z } from 'zod'

/**
 * Why a ticket In progress is not moving (docs/standards/ticket-stalls.md).
 *
 * Each reason is a structural fact about the ticket, its agent's work, runs,
 * reminders and coding sessions; none reads what anybody wrote. The fact is
 * the platform's. What it means, and what to do about it, is judged by the
 * agent or the person who reads it.
 */
export const TICKET_STALL_REASONS = [
  /** A question, an approval, a form or a coding session waits for a person. */
  'waiting_person',
  /** The agent's work waits for a computer. */
  'waiting_machine',
  /** Nothing runs, and a ticket it depends on is not finished. */
  'blocked',
  /** The pull request merged, and the ticket is still In progress. */
  'merged',
  /** The agent's work ended or was parked, and nobody took the ticket over. */
  'stopped',
  /** It is assigned to an agent that never started. */
  'not_started',
  /** The agent's work is open, and nothing is running or scheduled. */
  'idle',
  /** Nothing at all has happened on it for days. */
  'quiet',
] as const
export const TicketStallReasonSchema = z.enum(TICKET_STALL_REASONS)
export type TicketStallReason = z.infer<typeof TicketStallReasonSchema>

/** A pause this long with nothing running or scheduled is no longer a pause. */
export const TICKET_STALL_IDLE_MS = 60 * 60 * 1000
/** Work a person does leaves no trace between updates, so it gets days. */
export const TICKET_STALL_QUIET_MS = 3 * 24 * 60 * 60 * 1000
/**
 * Work idle for longer than this is not woken by the sweep: the moment for the
 * platform to nudge it has passed, and it stays on the list people and agents
 * read. It also keeps a release from waking every old record at once.
 */
export const TICKET_STALL_WAKE_HORIZON_MS = 24 * 60 * 60 * 1000
