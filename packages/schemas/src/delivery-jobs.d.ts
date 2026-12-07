import { z } from 'zod';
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
export declare const PushDispatchJobPayloadSchema: z.ZodEffects<z.ZodObject<{
    messageId: z.ZodString;
    /** Sender name for agent/system messages, which have no user author id. */
    authorName: z.ZodOptional<z.ZodString>;
    authorUserId: z.ZodOptional<z.ZodString>;
    /** Explicit recipient set for a private agent-reply completion notification. */
    recipientUserIds: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    channelId: z.ZodString;
    threadId: z.ZodString;
    /** Conversation root used to make a delivered notification actionable. */
    rootMessageId: z.ZodOptional<z.ZodString>;
    organizationId: z.ZodString;
    contentSnippet: z.ZodString;
    /**
     * A protected reply requires the worker to load its current message basis
     * and recheck the recipient's entitlement before it sends a preview.
     */
    contentVisibility: z.ZodOptional<z.ZodEnum<["full", "generic"]>>;
    /**
     * What a generic notification says in place of its content, when the
     * sender is not an agent reply (a DeepWater notice says its research has
     * news). It names no content either; absent means the agent-reply wording.
     */
    genericBody: z.ZodOptional<z.ZodString>;
    /** Stable key for localizing a server-written DeepWater notice at delivery. */
    genericNoticeKind: z.ZodOptional<z.ZodEnum<["result", "failed", "blocked", "identity_changed", "start_unconfirmed", "start_identity_changed", "wake_unreachable", "wake_cap"]>>;
    /**
     * This is the answer to the recipient's own live turn (a run they started and
     * are waiting on), not news about somebody else's message. When it lands in a
     * reply thread, a client on that conversation's main feed is watching it
     * arrive, so the worker treats the feed as the destination too.
     */
    interactiveReply: z.ZodOptional<z.ZodLiteral<true>>;
    mentionUserIds: z.ZodArray<z.ZodString, "many">;
}, "strip", z.ZodTypeAny, {
    channelId: string;
    threadId: string;
    messageId: string;
    organizationId: string;
    contentSnippet: string;
    mentionUserIds: string[];
    rootMessageId?: string | undefined;
    authorName?: string | undefined;
    authorUserId?: string | undefined;
    recipientUserIds?: string[] | undefined;
    contentVisibility?: "full" | "generic" | undefined;
    genericBody?: string | undefined;
    genericNoticeKind?: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap" | undefined;
    interactiveReply?: true | undefined;
}, {
    channelId: string;
    threadId: string;
    messageId: string;
    organizationId: string;
    contentSnippet: string;
    mentionUserIds: string[];
    rootMessageId?: string | undefined;
    authorName?: string | undefined;
    authorUserId?: string | undefined;
    recipientUserIds?: string[] | undefined;
    contentVisibility?: "full" | "generic" | undefined;
    genericBody?: string | undefined;
    genericNoticeKind?: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap" | undefined;
    interactiveReply?: true | undefined;
}>, {
    channelId: string;
    threadId: string;
    messageId: string;
    organizationId: string;
    contentSnippet: string;
    mentionUserIds: string[];
    rootMessageId?: string | undefined;
    authorName?: string | undefined;
    authorUserId?: string | undefined;
    recipientUserIds?: string[] | undefined;
    contentVisibility?: "full" | "generic" | undefined;
    genericBody?: string | undefined;
    genericNoticeKind?: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap" | undefined;
    interactiveReply?: true | undefined;
}, {
    channelId: string;
    threadId: string;
    messageId: string;
    organizationId: string;
    contentSnippet: string;
    mentionUserIds: string[];
    rootMessageId?: string | undefined;
    authorName?: string | undefined;
    authorUserId?: string | undefined;
    recipientUserIds?: string[] | undefined;
    contentVisibility?: "full" | "generic" | undefined;
    genericBody?: string | undefined;
    genericNoticeKind?: "failed" | "result" | "start_unconfirmed" | "blocked" | "identity_changed" | "start_identity_changed" | "wake_unreachable" | "wake_cap" | undefined;
    interactiveReply?: true | undefined;
}>;
export type PushDispatchJobPayload = z.infer<typeof PushDispatchJobPayloadSchema>;
export declare const AnnouncementReminderJobPayloadSchema: z.ZodObject<{
    messageId: z.ZodString;
    senderUserId: z.ZodString;
    organizationId: z.ZodString;
    sourceActorContext: any;
}, "strip", z.ZodTypeAny, {
    [x: string]: any;
    messageId?: unknown;
    senderUserId?: unknown;
    organizationId?: unknown;
    sourceActorContext?: unknown;
}, {
    [x: string]: any;
    messageId?: unknown;
    senderUserId?: unknown;
    organizationId?: unknown;
    sourceActorContext?: unknown;
}>;
export type AnnouncementReminderJobPayload = z.infer<typeof AnnouncementReminderJobPayloadSchema>;
/**
 * A recipient-private durable-attention delivery. The API creates this queue
 * row in the same transaction as its UserAlert, so a source event cannot commit
 * without a recoverable push attempt.
 */
export declare const AttentionDispatchJobPayloadSchema: z.ZodObject<{
    alertId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    alertId: string;
}, {
    alertId: string;
}>;
export type AttentionDispatchJobPayload = z.infer<typeof AttentionDispatchJobPayloadSchema>;
/** One recipient's incoming-call notification fan-out. */
export declare const CallRingDispatchJobPayloadSchema: z.ZodObject<{
    callId: z.ZodString;
    userId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    userId: string;
    callId: string;
}, {
    userId: string;
    callId: string;
}>;
export type CallRingDispatchJobPayload = z.infer<typeof CallRingDispatchJobPayloadSchema>;
/** Stops a call notification on all currently registered devices for one user. */
export declare const CallRingCancelJobPayloadSchema: z.ZodObject<{
    callId: z.ZodString;
    userId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    userId: string;
    callId: string;
}, {
    userId: string;
    callId: string;
}>;
export type CallRingCancelJobPayload = z.infer<typeof CallRingCancelJobPayloadSchema>;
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
export declare const BUDGET_ALERT_DISPATCH_TOPIC = "budget.alert-dispatch";
export declare const BudgetAlertDispatchJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    scopeType: z.ZodEnum<["organization", "project", "team"]>;
    scopeId: z.ZodString;
    kind: z.ZodEnum<["threshold", "blocked"]>;
    period: z.ZodEnum<["weekly", "monthly", "yearly"]>;
    /**
     * Start of the budget window this alert belongs to, as the `budget_alerts`
     * marker row records it. The consumer uses it to build the delivery's
     * exactly-once claim key, so next month's alert for the same scope and kind
     * is a genuinely different notification and still rings. Optional only so a
     * job enqueued by an older instance still parses across a rolling deploy;
     * such a job claims on the coarser `period` label instead, which no
     * post-deploy job ever uses.
     */
    periodStart: z.ZodOptional<z.ZodString>;
    scopeLabel: z.ZodString;
    /** Raw UOA/Nessie scope name; absent on jobs queued before localized pushes. */
    scopeName: z.ZodOptional<z.ZodString>;
    percentUsed: z.ZodNullable<z.ZodNumber>;
    spentUsd: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    costLimitUsd: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    spentTokens: z.ZodOptional<z.ZodNumber>;
    tokenLimit: z.ZodOptional<z.ZodNullable<z.ZodNumber>>;
    reason: z.ZodString;
}, "strip", z.ZodTypeAny, {
    reason: string;
    kind: "blocked" | "threshold";
    organizationId: string;
    scopeType: "team" | "organization" | "project";
    scopeId: string;
    period: "weekly" | "monthly" | "yearly";
    scopeLabel: string;
    percentUsed: number | null;
    periodStart?: string | undefined;
    scopeName?: string | undefined;
    spentUsd?: number | null | undefined;
    costLimitUsd?: number | null | undefined;
    spentTokens?: number | undefined;
    tokenLimit?: number | null | undefined;
}, {
    reason: string;
    kind: "blocked" | "threshold";
    organizationId: string;
    scopeType: "team" | "organization" | "project";
    scopeId: string;
    period: "weekly" | "monthly" | "yearly";
    scopeLabel: string;
    percentUsed: number | null;
    periodStart?: string | undefined;
    scopeName?: string | undefined;
    spentUsd?: number | null | undefined;
    costLimitUsd?: number | null | undefined;
    spentTokens?: number | undefined;
    tokenLimit?: number | null | undefined;
}>;
export type BudgetAlertDispatchJobPayload = z.infer<typeof BudgetAlertDispatchJobPayloadSchema>;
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
export declare const TriggerHealthAlertJobPayloadSchema: z.ZodObject<{
    healthRevision: z.ZodNumber;
    visibilityRevision: z.ZodOptional<z.ZodString>;
    reason: z.ZodString;
    status: z.ZodEnum<["error", "needs_reauthorization"]>;
    triggerId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    status: "error" | "needs_reauthorization";
    reason: string;
    healthRevision: number;
    triggerId: string;
    visibilityRevision?: string | undefined;
}, {
    status: "error" | "needs_reauthorization";
    reason: string;
    healthRevision: number;
    triggerId: string;
    visibilityRevision?: string | undefined;
}>;
export type TriggerHealthAlertJobPayload = z.infer<typeof TriggerHealthAlertJobPayloadSchema>;
/**
 * `workflow.run.failure-dispatch` queue job — emitted once when a workflow run
 * reaches `failed` (the terminal-event seam dedupes), consumed by the worker to
 * push-notify the installation creator and the channel managers entitled to
 * act, deep-linking the run. Carries no raw error or input data — the link is
 * the diagnostic (W23).
 */
export declare const WorkflowRunFailureDispatchJobPayloadSchema: z.ZodObject<{
    organizationId: z.ZodString;
    workflowInstallationId: z.ZodString;
    workflowRunId: z.ZodString;
}, "strip", z.ZodTypeAny, {
    organizationId: string;
    workflowInstallationId: string;
    workflowRunId: string;
}, {
    organizationId: string;
    workflowInstallationId: string;
    workflowRunId: string;
}>;
export type WorkflowRunFailureDispatchJobPayload = z.infer<typeof WorkflowRunFailureDispatchJobPayloadSchema>;
