import { z } from 'zod'

import { AuthorizedActionContextSchema, UoaSessionIdentitySchema } from './access-context.js'
import { DeepCrmContinuationSchema } from './deepcrm.js'
import { ExecutorCodingSessionStatusSchema } from './executor-coding-sessions.js'
import {
  AgentIdSchema,
  ChannelIdSchema,
  RunIdSchema,
  TaskIdSchema,
  ThreadIdSchema,
} from './ids.js'
import { ProviderToolCallSchema } from './inference-core.js'
import { NonEmptyStringSchema, TimestampSchema } from './schema-primitives.js'
import { AgentMentionSchema } from './messaging.js'
import { DeepWaterNoticeKindSchema } from './deep-water-message-metadata.js'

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

/** Required work queued atomically with a successful run's terminal commit. */
export const RunCompletionFollowupJobPayloadSchema = z.object({
  completedAt: TimestampSchema,
  delivery: RunCompletionDeliverySchema,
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
 * (docs/standards/tech-and-run-budgets.md → "Three kinds of checkpoint").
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
      role: z.string().min(1),
      systemPrompt: z.string().nullable(),
    }),
  ),
  // Explicit agent targets from the message metadata. Ordinary agents are
  // keyed by agent id; a PA presence also carries its owner id.
  agentMentions: AgentMentionSchema.array().optional(),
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

/**
 * `push.dispatch` queue job — emitted by the api right after a message is
 * published to realtime, consumed by the worker to fan APNs/FCM push out to the
 * channel members' registered devices. Agent replies use `recipientUserIds` to
 * notify the person who started the interactive turn, rather than treating the
 * agent as a user author and accidentally excluding that person. Ids are plain
 * uuids (not branded) so the worker can use them directly against Prisma.
 * `contentSnippet` is the already-truncated ordinary notification body. A
 * restricted reply is read from its current message after live entitlement is
 * rechecked at delivery; recipients with previews disabled receive generic
 * wording. A `genericBody` always replaces content for a system notice.
 * `mentionUserIds` carries the resolved
 * @mention user ids, and an addressed mention keeps its framing even when its
 * content is withheld. All recipients see the durable sender as the title and
 * the channel as the destination subtitle; the alert and preference paths
 * retain the distinct mention semantics.
 *
 * Every enqueue carries a deterministic idempotency key — `push:<messageId>`
 * from the api, `push:reply:<runId>` from a run's interactive reply — and the
 * consumer claims a `push_send_claims` row per device before it calls a
 * provider, so one notification reaches a device at most once even when the job
 * is redelivered.
 */
export const PushDispatchJobPayloadSchema = z.object({
  messageId: z.string().uuid(),
  /** Sender name for agent/system messages, which have no user author id. */
  authorName: z.string().min(1).optional(),
  authorUserId: z.string().uuid().optional(),
  /** Explicit recipient set for a private agent-reply completion notification. */
  recipientUserIds: z.array(z.string().uuid()).min(1).optional(),
  channelId: z.string().uuid(),
  threadId: z.string().uuid(),
  /** Conversation root used to make a delivered notification actionable. */
  rootMessageId: z.string().uuid().optional(),
  organizationId: z.string().uuid(),
  contentSnippet: z.string(),
  /**
   * A protected reply requires the worker to load its current message basis
   * and recheck the recipient's entitlement before it sends a preview.
   */
  contentVisibility: z.enum(['full', 'generic']).optional(),
  /**
   * What a generic notification says in place of its content, when the
   * sender is not an agent reply (a DeepWater notice says its research has
   * news). It names no content either; absent means the agent-reply wording.
   */
  genericBody: z.string().trim().min(1).max(140).optional(),
  /** Stable key for localizing a server-written DeepWater notice at delivery. */
  genericNoticeKind: DeepWaterNoticeKindSchema.optional(),
  /**
   * This is the answer to the recipient's own live turn (a run they started and
   * are waiting on), not news about somebody else's message. When it lands in a
   * reply thread, a client on that conversation's main feed is watching it
   * arrive, so the worker treats the feed as the destination too.
   */
  interactiveReply: z.literal(true).optional(),
  mentionUserIds: z.array(z.string().uuid()),
}).superRefine((payload, context) => {
  if (payload.authorUserId === undefined && payload.recipientUserIds === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A push dispatch needs an author or explicit recipients.',
    })
  }
  if (payload.interactiveReply !== undefined && payload.recipientUserIds === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'An interactive reply notification needs explicit recipients.',
      path: ['interactiveReply'],
    })
  }
  if (payload.contentVisibility === 'generic' && payload.recipientUserIds === undefined) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A generic reply notification needs explicit recipients.',
    })
  }
  if (payload.genericBody !== undefined && payload.contentVisibility !== 'generic') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Only a generic notification replaces its content.',
      path: ['genericBody'],
    })
  }
  if (payload.genericNoticeKind !== undefined && payload.contentVisibility !== 'generic') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'A DeepWater notice key is only valid for a generic notification.',
      path: ['genericNoticeKind'],
    })
  }
})
export type PushDispatchJobPayload = z.infer<typeof PushDispatchJobPayloadSchema>

export const AnnouncementReminderJobPayloadSchema = z.object({
  messageId: z.string().uuid(),
  senderUserId: z.string().uuid(),
  organizationId: z.string().uuid(),
})
export type AnnouncementReminderJobPayload = z.infer<typeof AnnouncementReminderJobPayloadSchema>

/**
 * A recipient-private durable-attention delivery. The API creates this queue
 * row in the same transaction as its UserAlert, so a source event cannot commit
 * without a recoverable push attempt.
 */
export const AttentionDispatchJobPayloadSchema = z.object({
  alertId: z.string().uuid(),
})
export type AttentionDispatchJobPayload = z.infer<typeof AttentionDispatchJobPayloadSchema>

/** One recipient's incoming-call notification fan-out. */
export const CallRingDispatchJobPayloadSchema = z.object({
  callId: z.string().uuid(),
  userId: z.string().uuid(),
})
export type CallRingDispatchJobPayload = z.infer<typeof CallRingDispatchJobPayloadSchema>

/** Stops a call notification on all currently registered devices for one user. */
export const CallRingCancelJobPayloadSchema = z.object({
  callId: z.string().uuid(),
  userId: z.string().uuid(),
})
export type CallRingCancelJobPayload = z.infer<typeof CallRingCancelJobPayloadSchema>

/**
 * `budget.alert-dispatch` queue job — emitted by the worker's budget gate when a
 * scope Budget first crosses its warn threshold ('threshold') or first blocks a
 * run ('blocked') in a period. Consumed by the worker to notify org owners and
 * the budget scope's managers through the shared push pipeline (respecting each
 * recipient's push preferences). Durable once-per-period dedupe is enforced by
 * the `budget_alerts` marker row before this job is enqueued; the idempotency
 * key is a second guard. This carries only local ops telemetry — never any UOA
 * credits/statement data.
 */
export const BUDGET_ALERT_DISPATCH_TOPIC = 'budget.alert-dispatch'

export const BudgetAlertDispatchJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  scopeType: z.enum(['organization', 'project', 'team']),
  scopeId: z.string().uuid(),
  kind: z.enum(['threshold', 'blocked']),
  period: z.enum(['weekly', 'monthly', 'yearly']),
  /**
   * Start of the budget window this alert belongs to, as the `budget_alerts`
   * marker row records it. The consumer uses it to build the delivery's
   * exactly-once claim key, so next month's alert for the same scope and kind
   * is a genuinely different notification and still rings. Optional only so a
   * job enqueued by an older instance still parses across a rolling deploy;
   * such a job claims on the coarser `period` label instead, which no
   * post-deploy job ever uses.
   */
  periodStart: z.string().datetime().optional(),
  scopeLabel: z.string(),
  /** Raw UOA/Nessie scope name; absent on jobs queued before localized pushes. */
  scopeName: z.string().optional(),
  percentUsed: z.number().nullable(),
  spentUsd: z.number().nullable().optional(),
  costLimitUsd: z.number().nullable().optional(),
  spentTokens: z.number().optional(),
  tokenLimit: z.number().nullable().optional(),
  reason: z.string(),
})
export type BudgetAlertDispatchJobPayload = z.infer<typeof BudgetAlertDispatchJobPayloadSchema>

/**
 * `trigger.health-alert` queue job — emitted once per health transition when a
 * scheduled trigger becomes non-runnable (`error` or `needs_reauthorization`).
 * Consumed by the worker to write a durable `UserAlert` for the people who can
 * act and push it through the shared pipeline, deep-linking the trigger.
 *
 * `healthRevision` identifies the specific failure. It is the idempotency key
 * here and the `UserAlert.eventKey` component in the consumer, so a schedule
 * that keeps failing the same way notifies once rather than every sweep — the
 * distinction that separates this from the repeating-apology behaviour the
 * unattended-failure path deliberately avoids.
 *
 * Carries no raw provider error: the detail lives on the trigger row behind the
 * deep link, so a push notification cannot leak one.
 */
export const TriggerHealthAlertJobPayloadSchema = z.object({
  healthRevision: z.number().int().nonnegative(),
  reason: z.string(),
  status: z.enum(['error', 'needs_reauthorization']),
  triggerId: z.string().uuid(),
})
export type TriggerHealthAlertJobPayload = z.infer<typeof TriggerHealthAlertJobPayloadSchema>

/**
 * `workflow.run.failure-dispatch` queue job — emitted once when a workflow run
 * reaches `failed` (the terminal-event seam dedupes), consumed by the worker to
 * push-notify the installation creator and the channel managers entitled to
 * act, deep-linking the run. Carries no raw error or input data — the link is
 * the diagnostic (W23).
 */
export const WorkflowRunFailureDispatchJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  workflowInstallationId: z.string().uuid(),
  workflowRunId: z.string().uuid(),
})
export type WorkflowRunFailureDispatchJobPayload = z.infer<
  typeof WorkflowRunFailureDispatchJobPayloadSchema
>

export const WorkflowRunExecuteJobPayloadSchema = z.object({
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

// `knowledge.embed` queue job — enqueued in the same transaction that chunks a
// knowledge page version, consumed by the worker to fill the version's NULL
// chunk embeddings (copy-by-content-hash first, then batched provider calls).
// Idempotency key: kb-embed:<pageId>:<versionId>:<target-model/source-hash>.
export const KNOWLEDGE_EMBED_TOPIC = 'knowledge.embed'

export const KnowledgeInferenceOriginSchema = z.object({
  userId: z.string().uuid(),
  teamId: z.string().uuid(),
  agentId: z.string().uuid(),
  runId: z.string().uuid(),
  actorId: NonEmptyStringSchema,
  actorType: z.enum(['user', 'agent', 'service', 'system']),
  requestId: NonEmptyStringSchema,
  correlationId: NonEmptyStringSchema.optional(),
  systemComponent: NonEmptyStringSchema.optional(),
  /**
   * The session identity of the person whose save produced this version,
   * captured while that session existed. A job has no session, and a signing
   * deployment refuses any Ledger call without one, exactly as a scheduled
   * trigger's fire does. Optional because a persisted origin (backfill, a save
   * with no live request) has none; those embeds are skipped under signing
   * rather than signed as somebody else.
   */
  uoaIdentity: UoaSessionIdentitySchema.optional(),
})
export type KnowledgeInferenceOrigin = z.infer<
  typeof KnowledgeInferenceOriginSchema
>

export const KnowledgeEmbedJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  versionId: z.string().uuid(),
  origin: KnowledgeInferenceOriginSchema,
})
export type KnowledgeEmbedJobPayload = z.infer<typeof KnowledgeEmbedJobPayloadSchema>

// Canonical conversation indexing. The payload carries the expected content
// hash so a delayed/redelivered job can never write an embedding for an edited
// or tombstoned Message.
export const MESSAGE_EMBED_TOPIC = 'message.embed'

/**
 * Who a message's embed is done for, captured where a session exists: the
 * person's own send, or the run that replied to them. A sweep or backfill claim
 * has no session and carries no origin.
 */
export const MessageEmbedOriginSchema = z.object({
  userId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema,
})
export type MessageEmbedOrigin = z.infer<typeof MessageEmbedOriginSchema>

export const MessageEmbedJobPayloadSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  embeddingModel: NonEmptyStringSchema,
  messageId: z.string().uuid(),
  organizationId: z.string().uuid(),
  origin: MessageEmbedOriginSchema.optional(),
})
export type MessageEmbedJobPayload = z.infer<typeof MessageEmbedJobPayloadSchema>

// Canonical ticket indexing. A task's title/purpose/detail are one semantic
// document; the expected hash prevents a delayed job from projecting an older
// edit over the current ticket.
export const TASK_EMBED_TOPIC = 'task.embed'

export const TaskEmbedOriginSchema = z.object({
  userId: z.string().uuid(),
  uoaIdentity: UoaSessionIdentitySchema,
})
export type TaskEmbedOrigin = z.infer<typeof TaskEmbedOriginSchema>

export const TaskEmbedJobPayloadSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  embeddingModel: NonEmptyStringSchema,
  organizationId: z.string().uuid(),
  origin: TaskEmbedOriginSchema.optional(),
  taskId: TaskIdSchema,
})
export type TaskEmbedJobPayload = z.infer<typeof TaskEmbedJobPayloadSchema>

// The embedding model for knowledge page chunks is not pinned here: the worker
// (chunk embedding) and the api (query embedding) both read
// `ModelClient.embeddingModel`, so the two sides agree because they resolve the
// same deployment configuration rather than because two constants happen to
// match. Width is pinned by `EMBEDDING_DIMENSIONS` (./embedding.ts).

// `knowledge.extract` queue job — enqueued whenever a file-node page (or a new
// version of one) is written, consumed by the worker to deterministically pull
// text out of the uploaded blob (plain text / pdf / docx) so file uploads
// become searchable like native documents. This job is stage 1 of the file
// pipeline: extract (this job, writes chunk rows via
// replaceKnowledgePageVersionChunks) -> chunk (same transaction) -> the
// existing knowledge.embed job (enqueued only when chunks were actually
// written) fills in the embeddings. Idempotency key:
// kb-extract:<pageId>:<versionId>.
export const KNOWLEDGE_EXTRACT_TOPIC = 'knowledge.extract'

export const KnowledgeExtractJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  versionId: z.string().uuid(),
  attachmentId: z.string().uuid(),
  origin: KnowledgeInferenceOriginSchema,
})
export type KnowledgeExtractJobPayload = z.infer<typeof KnowledgeExtractJobPayloadSchema>

// The byte cap this job obeys, and the `knowledge.transfer` topic, live in
// ./knowledge-jobs.ts — this file was already at the 500-line cap.

// `attachment.thumbnail` queue job — enqueued after an upload whose preview
// could not be produced inline at the FileService store chokepoint: PDFs
// (first-page raster), animated/exotic images, images above the metadata-strip
// buffering threshold, and orgs that opted out of stripping. The worker
// re-opens the stored bytes under a hard size cap, renders one small WebP, and
// reports it back through `fileService.setThumbnail` (which owns the storage
// write, the quota gate, and the +bytes usage event). Failure is never fatal:
// the attachment simply ends up `thumbnailStatus = 'unavailable'` and clients
// fall back to the original. Idempotency key: thumb:<attachmentId>.
export const ATTACHMENT_THUMBNAIL_TOPIC = 'attachment.thumbnail'

export const AttachmentThumbnailJobPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  attachmentId: z.string().uuid(),
})
export type AttachmentThumbnailJobPayload = z.infer<typeof AttachmentThumbnailJobPayloadSchema>

export const TriggerEventDispatchJobPayloadSchema = z.object({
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
 * `trigger.document.dispatch` queue job — the end of one `document_changed`
 * trigger's quiet window for one page. Saves inside the window coalesce into
 * one job, so it carries no version: the handler reads the page's latest
 * version when it fires, and dedupes the delivery on
 * `doc:<triggerId>:<pageId>:<toVersionId>`.
 */
export const TRIGGER_DOCUMENT_DISPATCH_TOPIC = 'trigger.document.dispatch'

export const TriggerDocumentDispatchJobPayloadSchema = z.object({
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
  status: ExecutorCodingSessionStatusSchema.extract(['waiting_for_input', 'interrupted', 'failed', 'closed']),
  reason: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
})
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
