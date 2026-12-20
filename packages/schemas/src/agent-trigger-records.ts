import { z } from 'zod'
import { AgentIdSchema, ChannelIdSchema, ThreadIdSchema } from '@nessie/executor-protocol/ids'
import { AgentTriggerTypeSchema, RunStatusSchema } from './lifecycle.js'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { ARRIVAL_WATCH_STATES } from './arrival-watches.js'
import { PaginationParamsSchema } from '@nessie/executor-protocol/api'

export const AgentTriggerStatusSchema = z.enum([
  'active',
  'paused',
  'error',
  // Non-runnable, but repairable by an authorized person re-proving identity
  // rather than by editing the trigger — the surface offers a different
  // action for it, which is why it is a state and not a flavour of `error`.
  'needs_reauthorization',
])
export type AgentTriggerStatus = z.infer<typeof AgentTriggerStatusSchema>

/**
 * Whose a trigger is: `private` is one person's, read and changed by them
 * alone, and its runs act as that person; `team` is read by everybody who can
 * use its agent, and its runs act as the agent itself
 * (docs/standards/trigger-visibility.md). The words are the agent's own
 * (`AgentVisibilitySchema`), restated because that file re-exports this one.
 */
export const AgentTriggerVisibilitySchema = z.enum(['team', 'private'])
export type AgentTriggerVisibility = z.infer<typeof AgentTriggerVisibilitySchema>

export const ScheduledTriggerFailureSchema = z.enum([
  'agent_run_failed', 'workflow_run_failed', 'delivery_failed',
])

export const AgentTriggerRecordSchema = z.object({
  privateManualStart: z.boolean().optional(),
  repositoryFeedbackOnly: z.literal(true).optional(),
  scopeProjectId: z.string().uuid().optional(),
  id: z.string().uuid(),
  agentId: AgentIdSchema.optional(),
  agentName: z.string().optional(),
  workflowInstallationId: z.string().uuid().optional(),
  type: AgentTriggerTypeSchema,
  status: AgentTriggerStatusSchema,
  // Derived by the server from the identity the trigger carries, never stored beside it.
  visibility: AgentTriggerVisibilitySchema,
  enabled: z.boolean(),
  name: z.string().optional(),
  description: z.string().optional(),
  config: z.record(z.unknown()),
  // Why a non-runnable schedule stopped: a stable code the surface turns into
  // copy, plus the sentence the fire path composed. Without these the page can
  // show that a trigger failed but never what to do about it.
  healthReason: z.string().optional(),
  healthDetail: z.string().optional(),
  scheduledFailures: z.object({
    count: z.number().int().min(0).max(3),
    paused: z.boolean(),
    lastError: ScheduledTriggerFailureSchema.nullable(),
  }).optional(),
  webhookApiKey: z.string().optional(),
  hasWebhookApiKey: z.boolean().optional(),
  hasWebhookSigningSecret: z.boolean().optional(),
  targetChannelId: ChannelIdSchema.optional(),
  targetThreadId: ThreadIdSchema.optional(),
  lastFiredAt: TimestampSchema.optional(),
  nextRunAt: TimestampSchema.optional(),
  // A one-off schedule whose single occurrence is spent: nothing will run it
  // again until somebody gives it a new time. The server decides it, in one
  // place (`isDoneOneOffSchedule` in `@nessie/team-admin`), because the stored
  // `status` cannot: it stays `active` or `paused`, which is how a schedule
  // that had already run kept reading as Active. Present only when true, and
  // it outranks `status` on every surface.
  done: z.boolean().optional(),
  // An arrival watch's state (docs/standards/arrival-watches.md), derived by
  // the server like `done` (`arrivalWatchState`): watching, arrived or ended.
  // Present only on a watch. `arrived` and `ended` outrank `status`; a paused
  // or failing watch still reads as `watching`, and `status` says why.
  watchState: z.enum(ARRIVAL_WATCH_STATES).optional(),
  retiredAt: z.string().datetime().optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type AgentTriggerRecord = z.infer<typeof AgentTriggerRecordSchema>

/** Where a new trigger reports in an agent DM (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). */
export const TriggerConversationChoiceSchema = z.enum(['own', 'here'])
export type TriggerConversationChoice = z.infer<typeof TriggerConversationChoiceSchema>

export const CreateAgentTriggerBodySchema = z.object({
  type: AgentTriggerTypeSchema,
  name: z.string().min(1).optional(),
  description: z.string().min(1).optional(),
  enabled: z.boolean().optional(),
  // When selectable on a shared agent, schedules and intervals default to private.
  visibility: AgentTriggerVisibilitySchema.optional(),
  config: z.record(z.unknown()).optional(),
  nextRunAt: TimestampSchema.optional(),
  targetChannelId: ChannelIdSchema.optional(),
  targetThreadId: ThreadIdSchema.optional(),
  // In an agent's DM with one person: a standing trigger reports into a
  // conversation of its own (`own`), or into the thread named here (`here`).
  // `own` unless a thread is named. Ignored everywhere else.
  conversation: TriggerConversationChoiceSchema.optional(),
})
export type CreateAgentTriggerBody = z.infer<typeof CreateAgentTriggerBodySchema>

/**
 * What a trigger is doing *right now*, kept apart from the trigger record
 * itself: one is configuration a person edits, the other is run state that
 * changes under them, and folding the second into the first would make every
 * trigger read pay for a run aggregate.
 *
 * `running` is a list rather than a flag, and that is the whole answer to
 * "what if two are executing at once". A trigger fires by writing an
 * `AgentTriggerDelivery`, and `Run.triggerDeliveryId` is unique — so one
 * delivery carries at most one run, two concurrent executions are two entries
 * with two delivery ids, and nothing has to be inferred from timestamps. A
 * surface renders the count it is given; it never decides whether "running"
 * means one thing or two.
 */
export const AgentTriggerRunSchema = z.object({
  // Plain uuids, like the trigger record's own `id` beside it: this is a
  // read-only projection, not an identity the type system routes on.
  runId: z.string().uuid(),
  // Null only for a run predating delivery correlation; the run is still real.
  deliveryId: z.string().uuid().nullable(),
  startedAt: TimestampSchema.nullable(),
  status: RunStatusSchema,
})
export type AgentTriggerRun = z.infer<typeof AgentTriggerRunSchema>

export const AgentTriggerActivityRecordSchema = z.object({
  triggerId: z.string().uuid(),
  running: AgentTriggerRunSchema.array(),
  /**
   * How this trigger's most recent *finished* run ended — what turns a row
   * green once its spinner stops. Deliberately the run's outcome and not the
   * delivery's status: a delivery is `delivered` the moment the run is
   * enqueued, which says the trigger fired, not that the work succeeded.
   */
  lastOutcome: z.enum(['completed', 'failed', 'cancelled']).nullable(),
  lastFinishedAt: TimestampSchema.nullable(),
})
export type AgentTriggerActivityRecord = z.infer<typeof AgentTriggerActivityRecordSchema>

/**
 * One row of an agent's done one-off schedules: the record, and how its run
 * ended. The outcome rides with the row because these are read a page at a
 * time, and the activity read beside the live list would otherwise have to
 * cover every schedule the agent ever finished.
 */
export const AgentDoneTriggerRecordSchema = z.object({
  trigger: AgentTriggerRecordSchema,
  lastOutcome: AgentTriggerActivityRecordSchema.shape.lastOutcome,
})
export type AgentDoneTriggerRecord = z.infer<typeof AgentDoneTriggerRecordSchema>

/**
 * Which of an agent's triggers a list read answers. Absent is all of them;
 * `live` leaves out the done one-off schedules, which are read a page at a time.
 */
export const AgentTriggerListQuerySchema = z.object({ state: z.enum(['live']).optional() })
export type AgentTriggerListQuery = z.infer<typeof AgentTriggerListQuerySchema>

/** A page of done one-off schedules; `threadId` narrows it to one conversation's, as its Triggers tab asks. */
export const AgentDoneTriggerListQuerySchema = PaginationParamsSchema.extend({ threadId: ThreadIdSchema.optional() })
export type AgentDoneTriggerListQuery = z.infer<typeof AgentDoneTriggerListQuerySchema>
