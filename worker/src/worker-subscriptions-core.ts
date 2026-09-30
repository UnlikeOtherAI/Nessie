import { registerRunSubscriptions } from './worker-run-subscriptions.js'
import { registerSpreadsheetSubscriptions } from './worker-spreadsheet-subscriptions.js'
import {
  AttachmentThumbnailJobPayloadSchema,
  ATTACHMENT_THUMBNAIL_TOPIC,
  AttentionDispatchJobPayloadSchema,
  AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC,
  AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC,
  AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC,
  AutomaticMembershipProvisionJobPayloadSchema,
  AutomaticMembershipReconcileJobPayloadSchema,
  AutomaticMembershipRevalidateJobPayloadSchema,
  BUDGET_ALERT_DISPATCH_TOPIC,
  BudgetAlertDispatchJobPayloadSchema,
  CallRingCancelJobPayloadSchema,
  CallRingDispatchJobPayloadSchema,
  COMMS_CONTACT_JUDGE_TOPIC,
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  CommsContactJudgeJobPayloadSchema,
  CommsContactNameEmbedJobPayloadSchema,
  CONVERSATION_TITLE_TOPIC,
  ConversationTitleJobPayloadSchema,
  DEEPSIGNAL_INSIGHT_FANOUT_TOPIC,
  DeepSignalInsightFanoutJobPayloadSchema,
  ExecutionEnvironmentAllocateJobPayloadSchema,
  ExecutionEnvironmentTerminateJobPayloadSchema,
  KNOWLEDGE_EMBED_TOPIC,
  KNOWLEDGE_EXTRACT_TOPIC,
  KNOWLEDGE_TRANSFER_TOPIC,
  KnowledgeTransferJobPayloadSchema,
  KnowledgeEmbedJobPayloadSchema,
  KnowledgeExtractJobPayloadSchema,
  MESSAGE_EMBED_TOPIC,
  MessageEmbedJobPayloadSchema,
  TASK_EMBED_TOPIC,
  TaskEmbedJobPayloadSchema,
  PushDispatchJobPayloadSchema,
  AnnouncementReminderJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema,
  TriggerHealthAlertJobPayloadSchema,
  TRIGGER_WEBHOOK_DISPATCH_TOPIC,
  TriggerWebhookDispatchJobPayloadSchema,
  WorkflowRunExecuteJobPayloadSchema,
  WorkflowRunFailureDispatchJobPayloadSchema,
} from '@nessie/schemas'
import { DASHBOARD_REFRESH_TOPIC } from '@nessie/dashboard'
import { createLedgerDecisionClient, isLedgerEndpoint, recordInferenceUsage } from '@nessie/runtime'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { refreshDashboardDataSource } from './control/dashboard-refresh.js'
import { runDeepSignalInsightFanout } from './control/deepsignal-insight.js'
import { allocateExecutionEnvironmentInstance, terminateExecutionEnvironmentInstance } from './control/execution.js'
import { executeAttachmentThumbnailJob } from './control/attachment-thumbnail.js'
import { executeAutomaticMembershipProvisionJob } from './control/automatic-membership/provision.js'
import { executeAutomaticMembershipReconcileJob } from './control/automatic-membership/reconcile.js'
import { executeAutomaticMembershipRevalidateJob } from './control/automatic-membership/revalidate.js'
import { executeKnowledgeEmbedJob } from './control/knowledge-embed.js'
import { executeKnowledgeExtractJob } from './control/knowledge-extract.js'
import { executeKnowledgeTransferJob } from './control/knowledge-transfer.js'
import { executeMessageEmbedJob } from './control/message-embed.js'
import { executeConversationTitleJob } from './control/conversation-title.js'
import { executeCommsContactJudgeJob } from './control/comms-contact-judge.js'
import { executeCommsContactNameEmbedJob } from './control/comms-contact-name-embed.js'
import { executeTaskEmbedJob } from './control/task-embed.js'
import { handlePushDispatch } from './control/push-dispatch.js'
import { handleAnnouncementReminders } from './control/announcement-reminders.js'
import { handleBudgetAlertDispatch } from './control/budget-alert-dispatch.js'
import { handleTriggerHealthAlert } from './control/trigger-health-dispatch.js'
import { handleWorkflowRunFailureDispatch } from './control/workflow-failure-dispatch.js'
import { handleAttentionDispatch } from './control/attention-dispatch.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import { dispatchEventTriggers, dispatchWebhookTrigger } from './control/triggers.js'
import { executeWorkflowRun } from './control/workflows.js'
import { executeExecutorCommandJob, subscribeExecutorCommandLanes } from './control/executor-commands.js'
import { handleCallRingDispatch, handleCallRingCancel } from './control/call-ring-dispatch.js'
import { handleCallRingTimeout } from './control/call-lifecycle.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { registerTaskSetWorker } from './task-sets/register.js'
export const registerWorkerCoreSubscriptions = (deps: WorkerCoreSubscriptionDeps): boolean => {
  registerTaskSetWorker(deps)
  const {
    abortSignal,
    config,
    encryptionKeyRing,
    fileService,
    ledgerIdentity,
    modelClient,
    prisma,
    realtimeTransport,
    runnerLabelPrefix,
    subscribe,
  } = deps
  // The same condition `index.ts` uses to sign every model call: a signer is
  // configured and the model routes through Ledger. Under it, a background
  // embed with no captured session identity is refused on every attempt.
  const ledgerSigningConfigured =
    ledgerIdentity !== null && isLedgerEndpoint(config.model.baseUrl)
  const decisionClient = config.model.baseUrl && config.model.apiKey && isLedgerEndpoint(config.model.baseUrl)
    ? createLedgerDecisionClient({
        baseUrl: config.model.baseUrl,
        apiKey: config.model.apiKey,
        requestHeaders: ledgerIdentity
          ? (attribution) => ledgerIdentity.requestHeaders(attribution, { requireUoaIdentity: true })
          : undefined,
        recordUsage: (invocations, attribution) => recordInferenceUsage(prisma, { attribution, invocations }),
      })
    : undefined
subscribe(
  'call.ring-timeout',
  async (job) => {
    const payload = job.payload as { callId?: unknown }
    if (typeof payload.callId !== 'string') return
    await handleCallRingTimeout(prisma, realtimeTransport, payload.callId)
  },
  { signal: abortSignal },
)
registerRunSubscriptions(deps, { decisionClient, ledgerSigningConfigured })
subscribeExecutorCommandLanes(
  subscribe,
  async (job) => {
    await executeExecutorCommandJob(prisma, encryptionKeyRing, job.payload)
  },
  { signal: abortSignal },
)
// Fail fast at startup, not per-notification: a malformed VAPID configuration
// disables web push with one clear warning.
const webPush = resolveWebPushCredentials(config.webPush)
if (webPush.status === 'invalid') {
  console.warn('[worker] Web Push disabled — invalid VAPID configuration:', webPush.reason)
}
const webPushCreds = webPush.status === 'configured' ? webPush.credentials : undefined
subscribe(
  'call.ring-dispatch',
  async (job) => {
    const payload = CallRingDispatchJobPayloadSchema.parse(job.payload)
    await handleCallRingDispatch({
      authSecret: config.auth.secret ?? '',
      encryptionKeyRing,
      prisma,
      ...(webPushCreds ? { webPush: webPushCreds } : {}),
    }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  'call.ring-cancel',
  async (job) => {
    const payload = CallRingCancelJobPayloadSchema.parse(job.payload)
    await handleCallRingCancel({
      authSecret: config.auth.secret ?? '',
      encryptionKeyRing,
      prisma,
      ...(webPushCreds ? { webPush: webPushCreds } : {}),
    }, payload)
  },
  { signal: abortSignal },
)

subscribe(
  'attention.dispatch',
  async (job) => {
    const payload = AttentionDispatchJobPayloadSchema.parse(job.payload)
    await handleAttentionDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
// Every `push.dispatch` enqueue carries a deterministic idempotency key
// (`push:<messageId>` from the API, `push:reply:<runId>` from a run's
// interactive reply), so two enqueues collapse to one job; the handler then
// claims a `push_send_claims` row per endpoint before it calls a provider, so
// a job redelivered by a drain, a lock expiry or a nack skips every endpoint
// whose claim already reads `sent`, and genuinely retries the ones whose
// earlier attempt never reached the provider, because those claims were
// released. The guarantee that gives, and the cases it does not cover, are
// stated once in `control/push-send-claim.ts`; nothing here strengthens it.
// `push_deliveries` stays what it was — the post-send outcome log, not the
// guard.
subscribe(
  'push.dispatch',
  async (job) => {
    const payload = PushDispatchJobPayloadSchema.parse(job.payload)
    await handlePushDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  'announcement.remind',
  async (job) => {
    const payload = AnnouncementReminderJobPayloadSchema.parse(job.payload)
    await handleAnnouncementReminders({ prisma, realtimeTransport }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  BUDGET_ALERT_DISPATCH_TOPIC,
  async (job) => {
    const payload = BudgetAlertDispatchJobPayloadSchema.parse(job.payload)
    await handleBudgetAlertDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  'trigger.health-alert',
  async (job) => {
    const payload = TriggerHealthAlertJobPayloadSchema.parse(job.payload)
    await handleTriggerHealthAlert(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)

subscribe(
  'workflow.run.failure-dispatch',
  async (job) => {
    const payload = WorkflowRunFailureDispatchJobPayloadSchema.parse(job.payload)
    await handleWorkflowRunFailureDispatch(
      {
        prisma,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)

registerSpreadsheetSubscriptions(deps)
subscribe(
  KNOWLEDGE_EMBED_TOPIC,
  async (job) => {
    const payload = KnowledgeEmbedJobPayloadSchema.parse(job.payload)
    await executeKnowledgeEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  KNOWLEDGE_EXTRACT_TOPIC,
  async (job) => {
    const payload = KnowledgeExtractJobPayloadSchema.parse(job.payload)
    await executeKnowledgeExtractJob({ fileService, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
// Subscribed before anything enqueues it, so the consumer side is deployed
// first: a job on a topic no replica has claimed sits in the queue, but a
// payload shape a running replica cannot parse fails the job.
subscribe(
  KNOWLEDGE_TRANSFER_TOPIC,
  async (job) => {
    const payload = KnowledgeTransferJobPayloadSchema.parse(job.payload)
    await executeKnowledgeTransferJob({ fileService, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  MESSAGE_EMBED_TOPIC,
  async (job) => {
    const payload = MessageEmbedJobPayloadSchema.parse(job.payload)
    await executeMessageEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
// A conversation's short title, enqueued with the first message that named it.
subscribe(
  CONVERSATION_TITLE_TOPIC,
  async (job) => {
    const payload = ConversationTitleJobPayloadSchema.parse(job.payload)
    await executeConversationTitleJob(
      { ledgerSigningConfigured, modelClient, prisma, realtime: realtimeTransport },
      payload,
    )
  },
  { signal: abortSignal },
)
// A contact identity's sender name, then the model-judged shortlist it opens
// (docs/plans/2026-09-28-comms/contact-identities/suggestions.md §6).
subscribe(
  COMMS_CONTACT_NAME_EMBED_TOPIC,
  async (job) => {
    const payload = CommsContactNameEmbedJobPayloadSchema.parse(job.payload)
    await executeCommsContactNameEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  COMMS_CONTACT_JUDGE_TOPIC,
  async (job) => {
    const payload = CommsContactJudgeJobPayloadSchema.parse(job.payload)
    await executeCommsContactJudgeJob({ ledgerIdentity, ledgerSigningConfigured, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  TASK_EMBED_TOPIC,
  async (job) => {
    const payload = TaskEmbedJobPayloadSchema.parse(job.payload)
    await executeTaskEmbedJob({ ledgerSigningConfigured, modelClient, prisma }, payload)
  },
  { signal: abortSignal },
)
subscribe(
  ATTACHMENT_THUMBNAIL_TOPIC,
  async (job) => {
    const payload = AttachmentThumbnailJobPayloadSchema.parse(job.payload)
    await executeAttachmentThumbnailJob({ fileService, prisma }, payload)
  },
  { signal: abortSignal },
)
// Automatic team access after sign-in
// (docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md).
// The instance flag reaches every handler and the sweep, so switching it off
// stops provisioning on rules that already exist — the routes alone cannot,
// because they 404 when it is off and take the emergency stop with them.
const automaticMembershipEnabled = config.automaticMembership.enabled
subscribe(
  AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC,
  async (job) => {
    const payload = AutomaticMembershipProvisionJobPayloadSchema.parse(job.payload)
    await executeAutomaticMembershipProvisionJob(
      { enabled: automaticMembershipEnabled, prisma },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  AUTOMATIC_MEMBERSHIP_RECONCILE_TOPIC,
  async (job) => {
    const payload = AutomaticMembershipReconcileJobPayloadSchema.parse(job.payload)
    await executeAutomaticMembershipReconcileJob(
      { enabled: automaticMembershipEnabled, prisma },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribe(
  AUTOMATIC_MEMBERSHIP_REVALIDATE_TOPIC,
  async (job) => {
    const payload = AutomaticMembershipRevalidateJobPayloadSchema.parse(job.payload)
    await executeAutomaticMembershipRevalidateJob(
      { enabled: automaticMembershipEnabled, prisma },
      payload,
    )
  },
  { signal: abortSignal },
)
// Dashboards: one cache per source, refreshed here and nowhere else, so
// viewing a dashboard never causes an outbound request.
const dashboardEgressPolicy = {
  deniedOrigins: [config.api.publicUrl].filter((value): value is string => Boolean(value)),
}
const dashboardSecretResolver = createMcpSecretResolver(prisma, encryptionKeyRing)
const dashboardRefreshDeps = {
  prisma,
  fileService,
  egressPolicy: dashboardEgressPolicy,
  resolveCredential: async (ref: string) =>
    ref.startsWith('secret_dashboard_') ? dashboardSecretResolver.resolve(ref) : null,
  realtimeTransport,
}
subscribe(
  DASHBOARD_REFRESH_TOPIC,
  async (job) => {
    const payload = job.payload as { sourceId?: unknown }
    if (typeof payload?.sourceId !== 'string') return
    await refreshDashboardDataSource(dashboardRefreshDeps, { sourceId: payload.sourceId })
  },
  { signal: abortSignal },
)
subscribe(
  'trigger.event.dispatch',
  async (job) => {
    const payload = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
    await dispatchEventTriggers(prisma, payload)
  },
  {
    signal: abortSignal,
  },
)
// Inbound webhook deliveries. The intake route verifies and acks; the fire
// happens here, on the same seam the scheduler and event dispatch use
// (docs/standards/horizontal-scaling/overview.md § 3).
subscribe(
  TRIGGER_WEBHOOK_DISPATCH_TOPIC,
  async (job) => {
    const payload = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
    await dispatchWebhookTrigger(prisma, payload)
  },
  {
    signal: abortSignal,
  },
)
// DeepSignal proactive insights: the receiver verifies and routes, the
// per-recipient digest fan-out runs here.
subscribe(
  DEEPSIGNAL_INSIGHT_FANOUT_TOPIC,
  async (job) => {
    const payload = DeepSignalInsightFanoutJobPayloadSchema.parse(job.payload)
    await runDeepSignalInsightFanout({ prisma, realtimeTransport }, payload)
  },
  {
    signal: abortSignal,
  },
)
subscribe(
  'workflow.run.execute',
  async (job) => {
    const payload = WorkflowRunExecuteJobPayloadSchema.parse(job.payload)
    await executeWorkflowRun({
      actorContext: payload.actorContext,
      ledgerIdentity,
      prisma,
      workflowRunId: payload.workflowRunId,
    })
  },
  {
    signal: abortSignal,
  },
)
subscribe(
  'execution.environment.allocate',
  async (job) => {
    const payload = ExecutionEnvironmentAllocateJobPayloadSchema.parse(job.payload)
    await allocateExecutionEnvironmentInstance(prisma, {
      instanceId: payload.instanceId,
      runnerLabelPrefix,
    })
  },
  {
    signal: abortSignal,
  },
)
subscribe(
  'execution.environment.terminate',
  async (job) => {
    const payload = ExecutionEnvironmentTerminateJobPayloadSchema.parse(job.payload)
    await terminateExecutionEnvironmentInstance(prisma, payload.instanceId)
  },
  {
    signal: abortSignal,
  },
)
  return automaticMembershipEnabled
}
