import { z } from 'zod'

import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { DeepCrmContinuationSchema } from './deepcrm.js'
import { TicketSessionQuestionIdSchema } from './ticket-work.js'
import { ExecutorCodingSessionStatusSchema } from '@nessie/executor-protocol/executor-coding-sessions'
import {
  AgentIdSchema,
  ChannelIdSchema,
  RunIdSchema,
  TaskIdSchema,
  ThreadIdSchema,
} from '@nessie/executor-protocol/ids'
import { ProviderToolCallSchema } from '@nessie/executor-protocol/inference-core'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { AgentMentionSchema } from '@nessie/executor-protocol/messaging'

/** An exact UOA credit cap selected before a native run is admitted. */
// Agent defaults are stored as DECIMAL(20,6); rejecting a wider public value
// before admission avoids a cap that cannot be frozen in the product database.
export const RunCreditLimitSchema = z.string()
  .regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/)
  .refine((value) => value.split('.')[0]!.length <= 14)
export const RunCreditBudgetIntentSchema = z.object({
  limitCredits: RunCreditLimitSchema,
}).strict()
export type RunCreditBudgetIntent = z.infer<typeof RunCreditBudgetIntentSchema>

export const RUN_CREDIT_BUDGET_PREPARE_TOPIC = 'run.credit-budget.prepare'
export const RunCreditBudgetPrepareJobPayloadSchema = z.object({
  runId: RunIdSchema,
  authorizerActorContext: AuthorizedActionContextSchema,
}).strict()
export type RunCreditBudgetPrepareJobPayload = z.infer<typeof RunCreditBudgetPrepareJobPayloadSchema>

export const RunExecuteJobPayloadSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  creditBudgetIntent: RunCreditBudgetIntentSchema.optional(),
  /** Original authorizer of this run's cap; capped pending messages drain alone. */
  creditBudgetAuthorizerContext: AuthorizedActionContextSchema.optional(),
  agentId: AgentIdSchema,
  // Presence owner for a shared-channel Personal Assistant run. Omitted for
  // ordinary agents and PA DMs, whose existing `(agent, thread)` slot remains.
  principalUserId: z.string().uuid().optional(),
  // True only for a live human conversational turn (a person's chat message and
  // the agent's direct reply). Triggers (even manually fired), subtasks, mailbox,
  // and scheduled runs leave this unset — they are background automation and are
  // subject to budget throttling regardless of who initiated them.
  interactive: z.boolean().optional(),
  /**
   * Every message a drained pending batch folded into this run, in arrival
   * order (the latest is `messageId`). Only the drain sets it. An executor
   * conversation lease carries into a batched run only when every one of
   * these is the lease holder's own composer message, so a batch that mixed
   * in another member's message carries nothing.
   */
  batchMessageIds: z.array(z.string().uuid()).min(1).optional(),
  /**
   * The person whose own press brought a stopped run back: Continue, a card
   * answer, an approval, or Restart. Only `resumeSuspendedRun` and
   * `restartRun` set it, from the server-side press, on every run that press
   * makes. A card or approval resume acts as the parked run's own actor, so
   * this is the one field that says who pressed: an executor conversation
   * lease carries into a continuation only when it names the lease holder, and
   * the project-operator arm opens on any replay only when it names the actor.
   */
  resumedByUserId: z.string().uuid().optional(),
  messageId: NonEmptyStringSchema,
  parentPlanId: z.string().uuid().optional(),
  parentPlanStepId: z.string().uuid().optional(),
  parentWorkflowRunId: z.string().uuid().optional(),
  parentWorkflowStepRunId: z.string().uuid().optional(),
  promptOverride: z.string().min(1).optional(),
  /**
   * Calls the run executes before it asks the model anything — the shape the
   * agentic loop takes for a card press. Set by an approval resume whose
   * continuation must run the exact frozen call (`deepcrm.tool.continue`,
   * id `approval:<approvalId>`).
   */
  preparedToolCalls: z.array(ProviderToolCallSchema).min(1).max(8).optional(),
  /** The decision a DeepCRM approval continuation re-issues its parked call with. */
  deepCrmContinuation: DeepCrmContinuationSchema.optional(),
  runId: RunIdSchema,
  taskId: TaskIdSchema,
  threadId: ThreadIdSchema,
})
export type RunExecuteJobPayload = z.infer<typeof RunExecuteJobPayloadSchema>

export const RUN_COMPLETION_FOLLOWUP_TOPIC = 'run.completion.followup'

const RunCompletionReplySchema = z.object({
  rootMessageId: z.string().uuid(),
  replyCount: z.number().int().nonnegative(),
  lastReplyAt: TimestampSchema.nullable(),
  replyParticipantIds: z.array(z.string().uuid()),
})

const RunCompletionDeliverySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('message'),
    authoredByOwner: z.boolean(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    content: z.string(),
    createdAt: TimestampSchema,
    messageId: z.string().uuid(),
    restricted: z.boolean(),
    role: z.enum(['assistant', 'user']),
    reply: RunCompletionReplySchema.optional(),
  }),
  z.object({
    kind: z.literal('reaction'),
    sourceMessageId: z.string().uuid(),
    /**
     * Set when the platform itself marked the message — a one-on-one request
     * done without a written reply — so the follow-up announces it. A
     * reaction the agent added through `react` was announced when it was made.
     */
    emoji: z.string().min(1).optional(),
  }),
  /**
   * The run finished with nothing to say. Everything it had to deliver is
   * already in the conversation — a card it posted, a document it wrote — so
   * there is no message, no push and no mention scan, only the stream's end.
   */
  z.object({
    kind: z.literal('silent'),
  }),
  z.object({
    kind: z.literal('watch'),
    content: z.string(),
    editedAt: TimestampSchema,
    messageId: z.string().uuid(),
    restricted: z.boolean(),
  }),
])

/** Pointers and the digest of the exact selected evidence admitted into the model transcript. */
export const InvestigationReceiptsSchema = z.array(z.object({
  questionId: z.string().uuid(),
  sourceMessageId: z.string().uuid(),
  evidenceHash: z.string().regex(/^[0-9a-f]{64}$/),
}).strict()).max(64)
export type InvestigationReceipt = z.infer<typeof InvestigationReceiptsSchema>[number]

// The server writes the evidence receipts in the same update as the narrative note.
export const NarrativeCheckpointSourcesSchema = z.object({
  version: z.literal(1),
  links: z.array(z.object({ title: z.string().optional(), url: z.string() })),
  investigationReceipts: InvestigationReceiptsSchema,
}).strict().refine(({ investigationReceipts }) =>
  new Set(investigationReceipts.map(r => r.questionId)).size === investigationReceipts.length)

/** Required work queued atomically with a successful run's terminal commit. */
export const RunCompletionFollowupJobPayloadSchema = z.object({
  completedAt: TimestampSchema,
  delivery: RunCompletionDeliverySchema,
  investigationReceipts: InvestigationReceiptsSchema.optional(),
  iterations: z.number().int().nonnegative(),
  planId: z.string().uuid(),
  responseText: z.string(),
  rootStepId: z.string().uuid(),
  source: RunExecuteJobPayloadSchema,
  toolCallsUsed: z.number().int().nonnegative(),
})
export type RunCompletionFollowupJobPayload = z.infer<
  typeof RunCompletionFollowupJobPayloadSchema
>

/**
 * A non-interactive run's auto-continuation, waiting for its (agent, thread)
 * slot. A continuation that finds the slot taken waits for it rather than
 * leaving the stopped work to whichever run holds it
 * (docs/standards/run-checkpoints.md).
 */
export const RUN_AUTO_CONTINUATION_TOPIC = 'run.auto_continuation'

export const RunAutoContinuationJobPayloadSchema = z.object({
  /** How many times this continuation has tried to start, this one included. */
  attempt: z.number().int().positive(),
  checkpointId: z.string().uuid(),
  /** The stopped run's own job, which its continuation replays. */
  source: RunExecuteJobPayloadSchema,
  stoppedRun: z.object({
    agentId: z.string().uuid(),
    channelId: z.string().uuid(),
    id: z.string().uuid(),
    organizationId: z.string().uuid(),
    principalUserId: z.string().uuid().nullable(),
    replyPlacement: z.enum(['channel', 'thread']).nullable(),
    threadId: z.string().uuid(),
  }),
})
export type RunAutoContinuationJobPayload = z.infer<typeof RunAutoContinuationJobPayloadSchema>

export const OrchestrateDecideJobPayloadSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  creditBudgetIntent: RunCreditBudgetIntentSchema.optional(),
  /**
   * Bound agents as computed by createThreadMessage. Unbound mentions remain
   * pending invitations and enter a later replay only after they are bound.
   * Stored in payload so the worker never has to reconstruct channel identity.
   */
  channelAgents: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string().min(1),
      // A non-null principal turns the organization-singleton PA row into one
      // distinct engagement candidate for this channel member.
      principalUserId: z.string().uuid().optional(),
      presenceBindingId: z.string().uuid().optional(),
      role: z.string().min(1),
      systemPrompt: z.string().nullable(),
    }),
  ),
  // Explicit agent targets from the message metadata. Ordinary agents are
  // keyed by agent id; a PA presence also carries its owner id.
  agentMentions: AgentMentionSchema.array().optional(),
  /** Current room members selected by the composer and validated by the message producer. */
  selectedMentionUserIds: z.array(z.string().uuid()).optional(),
  channelId: ChannelIdSchema,
  // Empty for an attachment-only post, a pasted screenshot sent on its own:
  // its files are the message, and the decision reads their inventory line in
  // its place (`worker/src/run/orchestrate-context.ts`). Requiring text here
  // dead-lettered every such job, so nobody ever answered one.
  content: z.string(),
  messageId: z.string().uuid(),
  role: z.string().min(1),
  threadId: ThreadIdSchema,
})
export type OrchestrateDecideJobPayload = z.infer<typeof OrchestrateDecideJobPayloadSchema>

export const WorkflowRunExecuteJobPayloadSchema = z.object({
  graphVersion: z.literal(2).optional(),
  dispatchVersion: z.number().int().positive().optional(),
  actorContext: AuthorizedActionContextSchema,
  workflowRunId: z.string().uuid(),
})
export type WorkflowRunExecuteJobPayload = z.infer<typeof WorkflowRunExecuteJobPayloadSchema>

export const PersonalAssistantConfigSummarySchema = z.object({
  agentId: AgentIdSchema,
  model: z.string().optional(),
  provider: z.string().optional(),
  systemPromptPreview: z.string().optional(),
  toolIds: z.array(NonEmptyStringSchema),
  updatedAt: TimestampSchema,
})
export type PersonalAssistantConfigSummary = z.infer<
  typeof PersonalAssistantConfigSummarySchema
>

export const PersonalAssistantBootstrapResponseSchema = z.object({
  agent: z.object({
    id: AgentIdSchema,
    name: z.literal('Personal Assistant'),
  }),
  channel: z.object({
    id: ChannelIdSchema,
    type: z.literal('dm'),
  }),
  thread: z.object({
    id: ThreadIdSchema,
    title: z.string().nullable().optional(),
  }),
  configSummary: PersonalAssistantConfigSummarySchema,
})
export type PersonalAssistantBootstrapResponse = z.infer<
  typeof PersonalAssistantBootstrapResponseSchema
>

export const ExecutionEnvironmentAllocateJobPayloadSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  instanceId: z.string().uuid(),
})
export type ExecutionEnvironmentAllocateJobPayload = z.infer<
  typeof ExecutionEnvironmentAllocateJobPayloadSchema
>

export const ExecutionEnvironmentTerminateJobPayloadSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  instanceId: z.string().uuid(),
})
export type ExecutionEnvironmentTerminateJobPayload = z.infer<
  typeof ExecutionEnvironmentTerminateJobPayloadSchema
>

export const TriggerEventDispatchJobPayloadSchema = z.object({
  /** Original database acceptance time. Older queue rows have no captured time. */
  acceptedAt: z.string().datetime({ offset: true }).optional(),
  eventPosition: z.string().regex(/^\d{20}$/).optional(),
  actorContext: AuthorizedActionContextSchema,
  dedupeKey: NonEmptyStringSchema.optional(),
  eventType: NonEmptyStringSchema,
  payload: z.record(z.unknown()),
  source: z.string().min(1),
})
export type TriggerEventDispatchJobPayload = z.infer<typeof TriggerEventDispatchJobPayloadSchema>

/**
 * `trigger.webhook.dispatch` queue job — one verified inbound delivery for one
 * agent-level `webhook` trigger.
 *
 * The intake routes (`POST /api/triggers/webhook` and
 * `POST /api/triggers/:triggerId/webhook`) authenticate the delivery, answer the
 * caller's misconfiguration questions synchronously — a paused trigger and an
 * agent bound to no channel are still 409s — and then enqueue. The fire itself
 * (the launch-origin preflight, the UOA identity check, the delivery row, the
 * kickoff message, the thread claim, the run and its task) runs in the worker
 * through the same `queueTriggerRun` seam the scheduler and event dispatch use,
 * so an instance recycled mid-fire no longer loses a delivery the sender was
 * already told 2xx for (docs/standards/horizontal-scaling/overview.md § 3; audit 9.2).
 *
 * `dedupeKey` is the caller's delivery id (`X-Nessie-Delivery-Id`,
 * `X-Github-Delivery`, `X-Request-Id`), or a per-request UUID when the sender
 * offers none — exactly the key the inline path already used. It is both the
 * enqueue's idempotency key (`trigger-webhook:<triggerId>:<dedupeKey>`) and,
 * namespaced as `webhook:<dedupeKey>`, the `agent_trigger_deliveries` dedupe key
 * the handler writes, so a provider retry collapses at both layers and a sender
 * with nothing to dedupe on keeps firing every time, as it does today.
 */
export const TRIGGER_WEBHOOK_DISPATCH_TOPIC = 'trigger.webhook.dispatch'

export const TriggerWebhookDispatchJobPayloadSchema = z.object({
  visibilityRevision: z.string().uuid().optional(),
  launchRevision: z.string().regex(/^\d{20}$/).optional(),
  eventPosition: z.string().regex(/^\d{20}$/).optional(),
  dedupeKey: NonEmptyStringSchema,
  payload: z.unknown(),
  triggerId: z.string().uuid(),
})
export type TriggerWebhookDispatchJobPayload =
  z.infer<typeof TriggerWebhookDispatchJobPayloadSchema>

/**
 * `trigger.ticket.dispatch` queue job — one `TaskEvent` for the
 * `ticket_changed` dispatcher to decide on
 * (docs/plans/2026-09-23-ticket-driven-agents/triggers.md, "Dispatch").
 *
 * It is enqueued in the same transaction that writes the event, so an event
 * cannot commit without a recoverable dispatch. It carries ids only: the
 * dispatcher reads the event, its origin and the board's triggers afresh, and
 * records each trigger's outcome as an `agent_trigger_deliveries` row with
 * dedupe key `ticket:<triggerId>:<taskEventId>`.
 */
export const TRIGGER_TICKET_DISPATCH_TOPIC = 'trigger.ticket.dispatch'

export const TriggerTicketDispatchJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  taskEventId: z.string().uuid(),
})
export type TriggerTicketDispatchJobPayload =
  z.infer<typeof TriggerTicketDispatchJobPayloadSchema>

/**
 * `ticket-work.thread-message` queue job — a person who can edit the board
 * wrote in a ticket's work thread. The message starts no ordinary run: the
 * message route enqueues this instead of orchestration, and the worker decides
 * it as a `thread_message` follow of the thread's live work record, with a
 * delivery deduped on `thread:<triggerId>:<messageId>`
 * (docs/standards/ticket-work.md → "The work thread").
 */
export const TICKET_WORK_THREAD_MESSAGE_TOPIC = 'ticket-work.thread-message'

export const TicketWorkThreadMessageJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  messageId: z.string().uuid(),
})
export type TicketWorkThreadMessageJobPayload =
  z.infer<typeof TicketWorkThreadMessageJobPayloadSchema>

/**
 * `ticket-work.started-ack` queue job — a person's own assignment or move
 * started an agent's ticket work. The pickup enqueues it in its own
 * transaction with idempotency key `ticket-work-started-ack:<workId>`, and the
 * handler posts the agent's acknowledgement into that person's conversation
 * with the agent (docs/standards/ticket-work.md → "Started-work
 * acknowledgement"). The conversation is opened by the handler, never by the
 * pickup: opening a new direct conversation can race the person opening it,
 * and a lost race must not abort the pickup's transaction.
 */
export const TICKET_WORK_STARTED_ACK_TOPIC = 'ticket-work.started-ack'

export const TicketWorkStartedAckJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  workId: z.string().uuid(),
}).strict()
export type TicketWorkStartedAckJobPayload =
  z.infer<typeof TicketWorkStartedAckJobPayloadSchema>

/**
 * `trigger.document.dispatch` queue job — the end of one `document_changed`
 * trigger's quiet window for one page. Saves inside the window coalesce into
 * one job, so it carries no version: the handler reads the page's latest
 * version when it fires, and dedupes the delivery on
 * `doc:<triggerId>:<pageId>:<toVersionId>`.
 */
export const TRIGGER_DOCUMENT_DISPATCH_TOPIC = 'trigger.document.dispatch'

export const TriggerDocumentDispatchJobPayloadSchema = z.object({
  launchRevision: z.string().regex(/^\d{20}$/).optional(),
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  triggerId: z.string().uuid(),
})
export type TriggerDocumentDispatchJobPayload =
  z.infer<typeof TriggerDocumentDispatchJobPayloadSchema>

/**
 * `ticket-work.session` queue job — a coding session named by a live work
 * record ended a turn, was interrupted, failed or went missing from its
 * machine's report (which counts as `closed`). The heartbeat intake enqueues
 * it inside the heartbeat transaction with idempotency key
 * `session:<sessionId>:<turn>:<status>`, so a report repeated by the next
 * heartbeat wakes nothing twice. `turn` is the session's turn number as the
 * report stated it; the handler skips a wake at or below the work record's
 * `lastObservedTurn`.
 *
 * `status` is only a status that wakes: a session that is `starting` or
 * `working` never does, so the payload cannot carry one. `reason` is the
 * report's categorical reason for an interruption or a failure
 * (`max_turn_minutes`, `host_lost`, …), which the wake's one line names.
 */
export const TICKET_WORK_SESSION_TOPIC = 'ticket-work.session'

export const TicketWorkSessionJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  workId: z.string().uuid(),
  sessionId: z.string().uuid(),
  turn: z.number().int().nonnegative(),
  status: ExecutorCodingSessionStatusSchema.extract(['working', 'waiting_for_input', 'interrupted', 'failed', 'closed']),
  questionId: TicketSessionQuestionIdSchema.optional(),
  reason: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
}).refine(wake => (wake.status === 'working') === Boolean(wake.questionId))
export type TicketWorkSessionJobPayload = z.infer<typeof TicketWorkSessionJobPayloadSchema>

/**
 * `ticket-work.sweep` queue job — the pool dispatcher and the one pass over
 * live work: dequeue onto free machines, quiet wakes, limits, standing-policy
 * re-checks, and a queued record whose job was lost. Every transaction that
 * may free a machine (a record ends, parks or moves to `waiting_machine`, a
 * session closes, a machine comes online, machine access is re-confirmed)
 * enqueues it with a short idempotency window, so dispatch is one idempotent
 * job; a periodic tick is only the backstop. Everything it needs is in the
 * database; `bucket` is the window's or tick's idempotency key, as on
 * `board-source.sync.sweep`.
 */
export const TICKET_WORK_SWEEP_TOPIC = 'ticket-work.sweep'

/**
 * `machinesOnly`: an enqueue by a transaction that may have freed a machine
 * (T5), which runs the machine steps alone — limits, machines back or gone,
 * the dequeue — and leaves quiet wakes, lost jobs and the UOA author re-check
 * to the periodic tick.
 */
export const TicketWorkSweepJobPayloadSchema = z.object({
  bucket: z.string().optional(),
  machinesOnly: z.literal(true).optional(),
}).strict()
export type TicketWorkSweepJobPayload = z.infer<typeof TicketWorkSweepJobPayloadSchema>

/**
 * Automatic team access after sign-in
 * (docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).
 *
 * None of these payloads carries an email address. The match is computed in the
 * login path from the address the token just asserted, in memory, and only rule
 * ids travel — `queue_jobs` rows are never purged, so a payload email would be
 * a permanent local copy of UOA identity data.
 */
export const AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC = 'automatic-membership.provision'
export const AutomaticMembershipProvisionJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  ruleIds: z.array(z.string().uuid()).min(1).max(200),
  uoaSub: NonEmptyStringSchema,
})
export type AutomaticMembershipProvisionJobPayload =
  z.infer<typeof AutomaticMembershipProvisionJobPayloadSchema>

export const AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC = 'automatic-membership.reconcile'
export const AutomaticMembershipReconcileJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  reconciliationId: z.string().uuid(),
})
export type AutomaticMembershipReconcileJobPayload =
  z.infer<typeof AutomaticMembershipReconcileJobPayloadSchema>

export const AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC = 'automatic-membership.revalidate'
export const AutomaticMembershipRevalidateJobPayloadSchema = z.object({
  domainId: z.string().uuid(),
})
export type AutomaticMembershipRevalidateJobPayload =
  z.infer<typeof AutomaticMembershipRevalidateJobPayloadSchema>

export * from './delivery-jobs.js'
export * from './content-indexing-jobs.js'
