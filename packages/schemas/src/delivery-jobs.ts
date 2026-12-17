import { ScheduledTriggerFailureSchema } from './agent-trigger-records.js'
import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { DeepWaterNoticeKindSchema } from './deep-water-message-metadata.js'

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
  sourceActorContext: AuthorizedActionContextSchema.optional(),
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
  scheduledFailure: ScheduledTriggerFailureSchema.optional(),
  visibilityRevision: z.string().optional(),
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

