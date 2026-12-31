import { z } from 'zod'

import type { AgentFailureNoticeKey } from './agent-failure-notice.js'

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
  /** Its agent cannot run at all: the last run was refused a model, a credential or credit. */
  'model_unavailable',
  /** The last run of its agent failed, and none has started since. */
  'failing',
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
  /** The agent's work is open, and nothing is running or planned. */
  'idle',
  /** Nothing at all has happened on it for days. */
  'quiet',
] as const
export const TicketStallReasonSchema = z.enum(TICKET_STALL_REASONS)
export type TicketStallReason = z.infer<typeof TicketStallReasonSchema>

/** A pause this long with nothing running or planned is no longer a pause: the agent's hourly check had its turn. */
export const TICKET_STALL_IDLE_MS = 60 * 60 * 1000
/** Work a person does leaves no trace between updates, so it gets days. */
export const TICKET_STALL_QUIET_MS = 3 * 24 * 60 * 60 * 1000

/**
 * Failures no later run repairs by itself: a person has to top up, reconnect or
 * choose another model. The class is stored on the run's `run.failed` event.
 */
export const RUN_FAILURES_WITHOUT_A_MODEL: ReadonlySet<string> = new Set<AgentFailureNoticeKey>([
  'auth', 'auth_permanent', 'billing', 'billing_configuration', 'credentials_missing', 'credentials_scope',
  'credits_exhausted', 'model_not_found', 'provider_connection_unavailable', 'provider_forbidden',
  // Local/CLI model failures no later run repairs by itself: signed out,
  // uninstalled, unsupported, changed, quota/turn failure, or broken host config.
  'local_cli_signed_out', 'local_cli_not_installed', 'local_cli_unsupported',
  'local_cli_incomplete', 'local_cli_changed',
  'local_configuration', 'local_endpoint_protocol',
])
