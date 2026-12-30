import { z } from 'zod'

/**
 * The run purpose and the closed vocabularies of ticket work, standing machine
 * access and agent reminders (docs/plans/2026-09-23-ticket-driven-agents).
 *
 * Each list is also a CHECK constraint (or a partial index's WHERE), first
 * written in `api/prisma/migrations/20260923220000_ticket_work_contracts`.
 * `api/test/ticket-work-contracts-migration.test.ts` reads every migration in
 * order and compares each list with the constraint's latest definition, and
 * `api/test/ticket-work-contracts-postgres.test.ts` compares it with the
 * migrated database. Adding a value is therefore two edits in one change: the
 * list here, and a new migration that drops and re-adds the CHECK.
 */

/**
 * The action purpose of every run a ticket's work record wakes. Such a run
 * acts as the agent with no effective user, and its kickoff is a hidden
 * `system` message rebuilt from the work record. A kickoff that pends behind a
 * busy thread therefore drains alone (`packages/db/src/thread-serialization.ts`):
 * folded into a batch it would lose its wake facts, and a person's message in
 * the same batch would be consumed under the agent's authority.
 */
export const TICKET_WORK_PURPOSE = 'ticket.work'

/**
 * Where one ticket's work stands. `queued`, `active`, `parked` and
 * `waiting_machine` are live; at most one live record exists per
 * (trigger, ticket), and at most one record holds each machine: the `active`
 * one, or the `waiting_machine` one waiting for that machine to reconnect.
 */
export const TicketWorkStatusSchema = z.enum([
  'queued',
  'active',
  'parked',
  'waiting_machine',
  'done',
  'cancelled',
  'failed',
])
export type TicketWorkStatus = z.infer<typeof TicketWorkStatusSchema>

/** The live statuses: the partial unique index's WHERE list. */
export const TICKET_WORK_LIVE_STATUSES = [
  'queued',
  'active',
  'parked',
  'waiting_machine',
] as const satisfies readonly TicketWorkStatus[]

/** The terminal statuses: a record in one carries `endedAt` and `endedReason`. */
export const TICKET_WORK_TERMINAL_STATUSES = [
  'done',
  'cancelled',
  'failed',
] as const satisfies readonly TicketWorkStatus[]

/**
 * The statuses that hold the record's pinned machine: the unique index
 * `agent_ticket_work_one_per_executor`'s WHERE list. A `waiting_machine`
 * record waiting for its pinned machine to reconnect keeps its slot, so a
 * queued ticket is never assigned to that machine first. One waiting for
 * machine access (suspended or not set up) names no executor, so it holds
 * nothing. A `parked` or `queued` record may still name an executor without
 * holding it.
 */
export const TICKET_WORK_MACHINE_HOLDING_STATUSES = [
  'active',
  'waiting_machine',
] as const satisfies readonly TicketWorkStatus[]

/**
 * Why a work record is in its status, shown on the chip and in the wake facts.
 * A terminal record's `endedReason` is drawn from the same list: the reason it
 * ended is the reason it is in its final state.
 */
export const TicketWorkStateReasonSchema = z.enum([
  'queued_no_free_machine',
  'queued_machines_offline',
  // Historical only, like the `limit_*` reasons below: a retired limit once
  // queued or stopped work. Nothing writes them now; older records keep them.
  'queued_daily_limit',
  'machine_access_not_set_up',
  'machine_access_suspended',
  'machine_access_ended',
  'machine_offline',
  'limit_wakes',
  'limit_hours',
  'limit_cost',
  'limit_daily',
  'left_flow',
  'research_complete',
  'research_effect_uncertain',
  'goal_completed',
  'goal_stopped',
  'merged',
  'mover_lost_access',
  'trigger_disabled',
  // The deployment's ledger refuses unsigned agent runs, and a `ticket.work`
  // run signs with no user identity, as event triggers do.
  'identity_unverifiable',
])
export type TicketWorkStateReason = z.infer<typeof TicketWorkStateReasonSchema>

/**
 * Why a ticket's agent was woken: the first block of every `ticket.work`
 * kickoff. These are configuration vocabulary the trigger's instructions are
 * sectioned by, not behaviour the platform attaches to them.
 *
 * One reason per `follow.kinds` entry: comment, description, priority, labels,
 * assignee, moved, thread_message and document. A `created` event straight
 * into a start-work column is a `pickup`.
 */
export const TicketWorkWakeReasonSchema = z.enum([
  'pickup',
  'research_resumed',
  'dequeued',
  'queued',
  'ticket_commented',
  'ticket_description_changed',
  'ticket_priority_changed',
  'ticket_labels_changed',
  'ticket_assignee_changed',
  'ticket_moved',
  'thread_message',
  'document_changed',
  'session_turn_ended',
  't3_request',
  'build_observed',
  'repository_feedback',
  'session_interrupted',
  'session_failed',
  'session_closed',
  'reminder',
  'quiet',
  'machine_back_online',
])
export type TicketWorkWakeReason = z.infer<typeof TicketWorkWakeReasonSchema>

/** A recorded pull request's state, exactly as `gh pr view --json state` spells it. */
export const TicketWorkPullRequestStateSchema = z.enum(['OPEN', 'CLOSED', 'MERGED'])

/**
 * One entry of `agent_ticket_work.session_origins`: the machine a coding
 * session was started on, the policy it was started under, and when the
 * worker recorded it (`ticket-work-session-origins.ts` in executor-manage).
 */
export const TicketWorkSessionOriginSchema = z.object({
  executorId: z.string().uuid(),
  policyId: z.string().uuid().optional(),
  actorUserId: z.string().uuid().optional(),
  contextId: z.string().min(1).optional(),
  startedAt: z.string().datetime(),
  /**
   * `reviewer`: the ticket's independent review session, started beside the
   * implementing one to review its pull request. Absent for the implementing
   * session, which every session recorded before roles existed is.
   */
  role: z.literal('reviewer').optional(),
}).refine((origin) => Boolean(origin.policyId || (origin.actorUserId && origin.contextId)), {
  message: 'A session must name its owner and context, or its historical policy.',
})
export type TicketWorkSessionOrigin = z.infer<typeof TicketWorkSessionOriginSchema>

export const TicketSessionQuestionIdSchema = z.string().regex(/^req-[0-9a-f-]{36}$/u)
export type TicketWorkPullRequestState = z.infer<typeof TicketWorkPullRequestStateSchema>

/**
 * A standing machine-access policy's lifecycle. `preparing` has a card out and
 * binds nothing; `live` binds; `suspended` binds nothing until the author
 * re-confirms; `ended` is final. Per trigger, at most one policy is `live` or
 * `suspended` and at most one is `preparing` (partial unique indexes), so a
 * confirm ends the policy it replaces in the same transaction.
 */
export const ExecutorStandingPolicyStatusSchema = z.enum([
  'preparing',
  'live',
  'suspended',
  'ended',
])
export type ExecutorStandingPolicyStatus = z.infer<typeof ExecutorStandingPolicyStatusSchema>

/** Why a live policy stopped binding until its author re-confirms. */
export const ExecutorStandingPolicySuspendedReasonSchema = z.enum([
  // A trigger edit changed a field the policy pinned.
  'trigger_changed',
  // A descriptor review changed a pool machine's pinned digest.
  'descriptor_changed',
  // The agent's definition changed: its instructions, model, tool policy or connectors.
  'agent_changed',
])
export type ExecutorStandingPolicySuspendedReason = z.infer<
  typeof ExecutorStandingPolicySuspendedReasonSchema
>

/**
 * Why a policy ended. The executor half matches the conversation-lease end
 * reasons, because the same fences end both; the rest are the fences only a
 * standing policy has.
 */
export const ExecutorStandingPolicyEndedReasonSchema = z.enum([
  // The author or an executor admin pressed End.
  'person',
  // The executor lost its private access to the author.
  'access_revoked',
  'executor_paused',
  'executor_drained',
  'executor_revoked',
  'descriptor_narrowed',
  // The author left the project or lost the right to edit the board.
  'author_lost_access',
  // uoa-roles deactivated the author.
  'author_deactivated',
  // The sweep found the author no longer listed by UOA.
  'author_left_organization',
  // The agent was unbound from the trigger's target channel.
  'agent_unbound',
  // The target channel was archived, made non-public or left the project: the
  // audience the author agreed to is no longer the one that reads the work.
  'target_channel_unavailable',
  // The project, the board or a pickup column was archived.
  'scope_archived',
  // Disabling the trigger ends its policy, as deleting it does: re-enabling
  // it takes a fresh confirmation.
  'trigger_disabled',
  'trigger_deleted',
  // A prepared card was never confirmed.
  'expired',
  // A new prepare (a changed pool or a raised limit) took its place.
  'replaced',
])
export type ExecutorStandingPolicyEndedReason = z.infer<
  typeof ExecutorStandingPolicyEndedReasonSchema
>

/**
 * Why the standing-policy binder bound no machine to one `ticket.work` run,
 * one per check it runs at every wake (docs/standards/ticket-work-machine-access.md
 * → "The machine owner's authority is read only by the standing-policy
 * binder"). Written on its audit row and its skipped delivery; not a CHECK.
 */
export const StandingPolicyBindRefusalReasonSchema = z.enum([
  'policy_not_live',
  'terms_changed',
  'author_unavailable',
  'machine_unavailable',
  'channel_unavailable',
  'not_this_work',
  'limit_reached',
  // The ticket left the trigger's board, or sits in a column that ends its work.
  'ticket_not_in_flow',
  // Binding failed unexpectedly (a lost connection, say): the run goes on unbound, told so.
  'bind_failed',
])
export type StandingPolicyBindRefusalReason = z.infer<typeof StandingPolicyBindRefusalReasonSchema>

/** A `check_back_in` reminder's lifecycle. */
export const AgentReminderStatusSchema = z.enum(['pending', 'fired', 'cancelled'])
export type AgentReminderStatus = z.infer<typeof AgentReminderStatusSchema>

/** Why a pending reminder was cancelled instead of firing. */
export const AgentReminderCancelledReasonSchema = z.enum([
  // A new reminder for the same work record replaced it.
  'replaced',
  // Its work record ended.
  'work_ended',
  // Its work record parked in review: it waits for people, and a person
  // moving the ticket back wakes the agent anyway.
  'work_parked',
  // A person pressed Cancel on the ticket's chip.
  'person',
  // It came due where its agent can no longer wake: the thread or its channel
  // is gone or archived, the channel became a system conversation, or the
  // agent is no longer in it. Outside ticket work only: a ticket's reminder
  // always fires, and its delivery says what the wake did.
  'undeliverable',
])
export type AgentReminderCancelledReason = z.infer<typeof AgentReminderCancelledReasonSchema>

/**
 * The action purpose of a run a `check_back_in` reminder wakes outside ticket
 * work. Such a run acts as the agent with no effective user and is not
 * interactive, and its kickoff drains alone
 * (`packages/db/src/thread-serialization.ts`): folded into a batch with a
 * person's message it would run under that person's identity — the reminder
 * would re-arm it — or consume their message under the agent's. A reminder in
 * ticket work wakes as `ticket.work` instead.
 */
export const AGENT_REMINDER_PURPOSE = 'agent.reminder'

/** `check_back_in`'s bounds, in minutes, and what the tool says when a value is outside them. */
export const CHECK_BACK_IN_MINUTES = { min: 5, max: 1440 } as const

/**
 * Live ticket work is checked at least this often: a longer `check_back_in`
 * there is shortened to it, and a run that ends without a pending reminder
 * gets one this far out (`ensureTicketWorkCheckBack`).
 */
export const TICKET_WORK_CHECK_BACK_MAX_MINUTES = 60

/**
 * Automatic fallback check interval (12 hours) for idle-waiting ticket work:
 * settled Review tickets (no active writers/reviewers or unsettled receipts,
 * including after a settled merge awaiting UAT) and cleanly idle tickets in
 * In progress or Review blocked on open formal prerequisites or awaiting an
 * answer. Event wakes (unblocking, comments, moves, session updates) fire at once.
 */
export const TICKET_WORK_IDLE_REVIEW_CHECK_BACK_MINUTES = 720

/**
 * When a ticket's T3 coding session is actively working, Nessie wakes the
 * agent automatically when the turn ends, fails, closes, or goes quiet for
 * 15 minutes. Any shorter `check_back_in` poll while a session is working is
 * raised to this safety-net floor so orchestration does not busy-poll.
 */
export const TICKET_WORK_ACTIVE_SESSION_CHECK_BACK_MIN_MINUTES = 30

/** How long an agent is told a reminder's note may be: a few lines, never a plan. */
export const AGENT_REMINDER_NOTE_MAX_CHARS = 600

/**
 * What is accepted. A model fills the limit it is told and cannot count to it, so
 * a refusal at exactly that limit costs one ticket run in five a second attempt.
 */
export const AGENT_REMINDER_NOTE_ACCEPTED_CHARS = 900

/**
 * How many of an agent's reminders may wait at once in one conversation
 * outside ticket work. It stops a self-wake from multiplying (each fire arming
 * several more), not a chain of check-backs: there is no count per day. In
 * ticket work a record holds one pending reminder, which a new one replaces,
 * and every fire counts as one of its wakes (`wakeCount`, an observation that
 * never stops work).
 */
export const AGENT_REMINDER_PENDING_PER_THREAD = 3
