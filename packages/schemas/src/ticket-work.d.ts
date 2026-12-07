import { z } from 'zod';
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
export declare const TICKET_WORK_PURPOSE = "ticket.work";
/**
 * Where one ticket's work stands. `queued`, `active`, `parked` and
 * `waiting_machine` are live; at most one live record exists per
 * (trigger, ticket), and at most one record holds each machine: the `active`
 * one, or the `waiting_machine` one waiting for that machine to reconnect.
 */
export declare const TicketWorkStatusSchema: z.ZodEnum<["queued", "active", "parked", "waiting_machine", "done", "cancelled", "failed"]>;
export type TicketWorkStatus = z.infer<typeof TicketWorkStatusSchema>;
/** The live statuses: the partial unique index's WHERE list. */
export declare const TICKET_WORK_LIVE_STATUSES: readonly ["queued", "active", "parked", "waiting_machine"];
/** The terminal statuses: a record in one carries `endedAt` and `endedReason`. */
export declare const TICKET_WORK_TERMINAL_STATUSES: readonly ["done", "cancelled", "failed"];
/**
 * The statuses that hold the record's pinned machine: the unique index
 * `agent_ticket_work_one_per_executor`'s WHERE list. A `waiting_machine`
 * record waiting for its pinned machine to reconnect keeps its slot, so a
 * queued ticket is never assigned to that machine first. One waiting for
 * machine access (suspended or not set up) names no executor, so it holds
 * nothing. A `parked` or `queued` record may still name an executor without
 * holding it.
 */
export declare const TICKET_WORK_MACHINE_HOLDING_STATUSES: readonly ["active", "waiting_machine"];
/**
 * Why a work record is in its status, shown on the chip and in the wake facts.
 * A terminal record's `endedReason` is drawn from the same list: the reason it
 * ended is the reason it is in its final state.
 */
export declare const TicketWorkStateReasonSchema: z.ZodEnum<["queued_no_free_machine", "queued_machines_offline", "queued_daily_limit", "machine_access_not_set_up", "machine_access_suspended", "machine_access_ended", "machine_offline", "limit_wakes", "limit_hours", "limit_cost", "limit_daily", "left_flow", "research_complete", "research_effect_uncertain", "goal_completed", "goal_stopped", "merged", "mover_lost_access", "trigger_disabled", "identity_unverifiable"]>;
export type TicketWorkStateReason = z.infer<typeof TicketWorkStateReasonSchema>;
/**
 * Why a ticket's agent was woken: the first block of every `ticket.work`
 * kickoff. These are configuration vocabulary the trigger's instructions are
 * sectioned by, not behaviour the platform attaches to them.
 *
 * One reason per `follow.kinds` entry: comment, description, priority, labels,
 * assignee, moved, thread_message and document. A `created` event straight
 * into a start-work column is a `pickup`.
 */
export declare const TicketWorkWakeReasonSchema: z.ZodEnum<["pickup", "research_resumed", "dequeued", "queued", "ticket_commented", "ticket_description_changed", "ticket_priority_changed", "ticket_labels_changed", "ticket_assignee_changed", "ticket_moved", "thread_message", "document_changed", "session_turn_ended", "session_interrupted", "session_failed", "session_closed", "reminder", "quiet", "machine_back_online"]>;
export type TicketWorkWakeReason = z.infer<typeof TicketWorkWakeReasonSchema>;
/** A recorded pull request's state, exactly as `gh pr view --json state` spells it. */
export declare const TicketWorkPullRequestStateSchema: z.ZodEnum<["OPEN", "CLOSED", "MERGED"]>;
/**
 * One entry of `agent_ticket_work.session_origins`: the machine a coding
 * session was started on, the policy it was started under, and when the
 * worker recorded it (`ticket-work-session-origins.ts` in executor-manage).
 */
export declare const TicketWorkSessionOriginSchema: z.ZodEffects<z.ZodObject<{
    executorId: z.ZodString;
    policyId: z.ZodOptional<z.ZodString>;
    actorUserId: z.ZodOptional<z.ZodString>;
    contextId: z.ZodOptional<z.ZodString>;
    startedAt: z.ZodString;
    /**
     * `reviewer`: the ticket's independent review session, started beside the
     * implementing one to review its pull request. Absent for the implementing
     * session, which every session recorded before roles existed is.
     */
    role: z.ZodOptional<z.ZodLiteral<"reviewer">>;
}, "strip", z.ZodTypeAny, {
    executorId: string;
    startedAt: string;
    role?: "reviewer" | undefined;
    policyId?: string | undefined;
    actorUserId?: string | undefined;
    contextId?: string | undefined;
}, {
    executorId: string;
    startedAt: string;
    role?: "reviewer" | undefined;
    policyId?: string | undefined;
    actorUserId?: string | undefined;
    contextId?: string | undefined;
}>, {
    executorId: string;
    startedAt: string;
    role?: "reviewer" | undefined;
    policyId?: string | undefined;
    actorUserId?: string | undefined;
    contextId?: string | undefined;
}, {
    executorId: string;
    startedAt: string;
    role?: "reviewer" | undefined;
    policyId?: string | undefined;
    actorUserId?: string | undefined;
    contextId?: string | undefined;
}>;
export type TicketWorkSessionOrigin = z.infer<typeof TicketWorkSessionOriginSchema>;
export declare const TicketSessionQuestionIdSchema: z.ZodString;
export type TicketWorkPullRequestState = z.infer<typeof TicketWorkPullRequestStateSchema>;
/**
 * A standing machine-access policy's lifecycle. `preparing` has a card out and
 * binds nothing; `live` binds; `suspended` binds nothing until the author
 * re-confirms; `ended` is final. Per trigger, at most one policy is `live` or
 * `suspended` and at most one is `preparing` (partial unique indexes), so a
 * confirm ends the policy it replaces in the same transaction.
 */
export declare const ExecutorStandingPolicyStatusSchema: z.ZodEnum<["preparing", "live", "suspended", "ended"]>;
export type ExecutorStandingPolicyStatus = z.infer<typeof ExecutorStandingPolicyStatusSchema>;
/** Why a live policy stopped binding until its author re-confirms. */
export declare const ExecutorStandingPolicySuspendedReasonSchema: z.ZodEnum<["trigger_changed", "descriptor_changed", "agent_changed"]>;
export type ExecutorStandingPolicySuspendedReason = z.infer<typeof ExecutorStandingPolicySuspendedReasonSchema>;
/**
 * Why a policy ended. The executor half matches the conversation-lease end
 * reasons, because the same fences end both; the rest are the fences only a
 * standing policy has.
 */
export declare const ExecutorStandingPolicyEndedReasonSchema: z.ZodEnum<["person", "access_revoked", "executor_paused", "executor_drained", "executor_revoked", "descriptor_narrowed", "author_lost_access", "author_deactivated", "author_left_organization", "agent_unbound", "target_channel_unavailable", "scope_archived", "trigger_disabled", "trigger_deleted", "expired", "replaced"]>;
export type ExecutorStandingPolicyEndedReason = z.infer<typeof ExecutorStandingPolicyEndedReasonSchema>;
/**
 * Why the standing-policy binder bound no machine to one `ticket.work` run,
 * one per check it runs at every wake (docs/standards/ticket-work-machine-access.md
 * → "The machine owner's authority is read only by the standing-policy
 * binder"). Written on its audit row and its skipped delivery; not a CHECK.
 */
export declare const StandingPolicyBindRefusalReasonSchema: z.ZodEnum<["policy_not_live", "terms_changed", "author_unavailable", "machine_unavailable", "channel_unavailable", "not_this_work", "limit_reached", "ticket_not_in_flow", "bind_failed"]>;
export type StandingPolicyBindRefusalReason = z.infer<typeof StandingPolicyBindRefusalReasonSchema>;
/** A `check_back_in` reminder's lifecycle. */
export declare const AgentReminderStatusSchema: z.ZodEnum<["pending", "fired", "cancelled"]>;
export type AgentReminderStatus = z.infer<typeof AgentReminderStatusSchema>;
/** Why a pending reminder was cancelled instead of firing. */
export declare const AgentReminderCancelledReasonSchema: z.ZodEnum<["replaced", "work_ended", "work_parked", "person", "undeliverable"]>;
export type AgentReminderCancelledReason = z.infer<typeof AgentReminderCancelledReasonSchema>;
/**
 * The action purpose of a run a `check_back_in` reminder wakes outside ticket
 * work. Such a run acts as the agent with no effective user and is not
 * interactive, and its kickoff drains alone
 * (`packages/db/src/thread-serialization.ts`): folded into a batch with a
 * person's message it would run under that person's identity — the reminder
 * would re-arm it — or consume their message under the agent's. A reminder in
 * ticket work wakes as `ticket.work` instead.
 */
export declare const AGENT_REMINDER_PURPOSE = "agent.reminder";
/** `check_back_in`'s bounds, in minutes, and what the tool says when a value is outside them. */
export declare const CHECK_BACK_IN_MINUTES: {
    readonly min: 5;
    readonly max: 1440;
};
/**
 * Live ticket work is checked at least this often: a longer `check_back_in`
 * there is shortened to it, and a run that ends without a pending reminder
 * gets one this far out (`ensureTicketWorkCheckBack`).
 */
export declare const TICKET_WORK_CHECK_BACK_MAX_MINUTES = 60;
/** How long a reminder's note may be: a line, never a plan. */
export declare const AGENT_REMINDER_NOTE_MAX_CHARS = 280;
/**
 * The caps on reminders outside ticket work. In ticket work a record holds
 * one pending reminder, which a new one replaces, and every fire counts
 * against the trigger's `wakesPerTicket`.
 */
export declare const AGENT_REMINDER_CAPS: {
    readonly pendingPerThread: 3;
    readonly perAgentPerDay: 24;
};
