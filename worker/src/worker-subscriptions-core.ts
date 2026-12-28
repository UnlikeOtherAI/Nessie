import { WORKFLOW_REPOSITORY_TOPIC } from '@nessie/schemas'
import { guardTicketRedelivery } from './run/ticket-drain-recovery.js'
import { dispatchRepositoryWorkflow } from './control/workflow-repository-events.js'
import { processUntrustedInput } from './control/untrusted-input.js'
import { INITIAL_TRIGGER_LAUNCH_REVISION } from '@nessie/db'
import { registerMessageDeliverySubscriptions } from './worker-subscriptions-message-delivery.js'
import { registerContentIndexingSubscriptions } from './worker-subscriptions-content-indexing.js'
import { deliverClientTaskReminder } from '@nessie/team-admin'
import { CLIENT_TASK_REMINDER_TOPIC, ClientTaskReminderJobSchema } from '@nessie/schemas'
import { GOAL_DISPATCH_TOPIC } from '@nessie/team-admin'
import { dispatchGoalContinuation } from './run/outcome-jobs/goal-dispatch.js'
import {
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
  DEEPSIGNAL_INSIGHT_FANOUT_TOPIC,
  DeepSignalInsightFanoutJobPayloadSchema,
  ExecutionEnvironmentAllocateJobPayloadSchema,
  ExecutionEnvironmentTerminateJobPayloadSchema,
  OrchestrateDecideJobPayloadSchema,
  RUN_CREDIT_BUDGET_PREPARE_TOPIC,
  RUN_COMPLETION_FOLLOWUP_TOPIC,
  RunCreditBudgetPrepareJobPayloadSchema,
  RunCompletionFollowupJobPayloadSchema,
  RunExecuteJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema,
  TriggerHealthAlertJobPayloadSchema,
  TRIGGER_WEBHOOK_DISPATCH_TOPIC, UNTRUSTED_INPUT_TOPIC,
  TriggerWebhookDispatchJobPayloadSchema,
  WorkflowRunExecuteJobPayloadSchema,
  WorkflowRunFailureDispatchJobPayloadSchema,
} from '@nessie/schemas'
import { DASHBOARD_REFRESH_TOPIC } from '@nessie/dashboard'
import { createLedgerDecisionClient, isLedgerEndpoint, recordInferenceUsage } from '@nessie/runtime'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { refreshDashboardDataSource } from './control/dashboard-refresh.js'
import { runDeepSignalInsightFanout } from './control/deepsignal-insight.js'
import { deliverMemoryOutcome } from './run/memory-outcome-delivery.js'
import { ENVIRONMENT_WORKFLOW_SETTLE_TOPIC, reconcileAllocatedWorkflowStep } from './control/execution/workflow-continuation.js'
import { allocateExecutionEnvironmentInstance, terminateExecutionEnvironmentInstance } from './control/execution.js'
import { executeAutomaticMembershipProvisionJob } from './control/automatic-membership/provision.js'
import { executeAutomaticMembershipReconcileJob } from './control/automatic-membership/reconcile.js'
import { executeAutomaticMembershipRevalidateJob } from './control/automatic-membership/revalidate.js'
import { handleBudgetAlertDispatch } from './control/budget-alert-dispatch.js'
import { handleTriggerHealthAlert } from './control/trigger-health-dispatch.js'
import { handleWorkflowRunFailureDispatch } from './control/workflow-failure-dispatch.js'
import { handleAttentionDispatch } from './control/attention-dispatch.js'
import { resolveWebPushCredentials } from './control/web-push-credentials.js'
import { dispatchEventTriggers, dispatchWebhookTrigger } from './control/triggers.js'
import { executeWorkflowRun } from './control/workflows.js'
import { executeRunJob } from './run/execute.js'
import { prepareRunCreditBudget } from './control/run-credit-budget.js'
import { executeRunCompletionFollowup } from './run/execute/completion-followup.js'
import { subscribeMemoryConsolidation } from './run/memory-consolidation.js'
import { loadLearnedMemoryService } from './run/learned-memory.js'
import { executeOrchestrateDecideJob } from './run/orchestrate.js'
import { executeExecutorCommandJob, subscribeExecutorCommandLanes } from './control/executor-commands.js'
import { handleCallRingDispatch, handleCallRingCancel } from './control/call-ring-dispatch.js'
import { handleCallRingTimeout } from './control/call-lifecycle.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'
import { registerTaskSetWorker } from './task-sets/register.js'
export const registerWorkerCoreSubscriptions = (deps: WorkerCoreSubscriptionDeps): boolean => {
  registerTaskSetWorker(deps)
  const {
    abortSignal,
    cloudBrowser,
    clientsIdentityOperation,
    config,
    deepCrm,
    deepSignalMcpIdentity,
    encryptionKeyRing,
    fileService,
    ledgerIdentity,
    localInferenceFrames,
    mcpSecrets,
    modelClient,
    pgListener,
    pool,
    prisma,
    queueProvider,
    realtimeTransport,
    runConcurrency,
    runnerLabelPrefix,
    subscribe,
    subscriptionSecrets,
    teamData,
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
  // The memory service for learned recall and admission; null without NESSIE_REMEMBER_URL.
  const learnedMemory = loadLearnedMemoryService()
  subscribe('memory.outcome.report', async job => deliverMemoryOutcome({ prisma, learnedMemory }, job.payload),
    { signal: abortSignal })
subscribe(
  'call.ring-timeout',
  async (job) => {
    const payload = job.payload as { callId?: unknown }
    if (typeof payload.callId !== 'string') return
    await handleCallRingTimeout(prisma, realtimeTransport, payload.callId)
  },
  { signal: abortSignal },
)
subscribe(
  RUN_CREDIT_BUDGET_PREPARE_TOPIC,
  async (job) => {
    await prepareRunCreditBudget(prisma,
      RunCreditBudgetPrepareJobPayloadSchema.parse(job.payload))
  },
  { signal: abortSignal },
)
subscribe(
  'run.execute',
  // The per-job signal, not the subscription's: it fires on a drain, on a
  // lost lock, and on an abandon, and it is what lets a 45-minute agentic run
  // reach its crash checkpoint and hand the run back inside the shutdown
  // grace instead of being killed mid-inference.
  async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    let busyTicket = false
    await executeRunJob(
      {
        cloudBrowser,
        clientsIdentityOperation,
        decisionClient,
        deepCrm,
        deepSignalMcpIdentity,
        atRestEncryptionKeyRing: encryptionKeyRing,
        executorCommandEncryptionSecret: encryptionKeyRing,
        personalInferenceConfig: config,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        uoaAssuranceResolver: deps.uoaAssuranceResolver,
        learnedMemory,
        ledgerIdentity,
        localInferenceFrames,
        mcpSecrets,
        modelClient,
        pgListener,
        prisma,
        queueProvider,
        realtimeTransport,
        searchConfig: { modelClient, pool },
        subscriptionSecrets,
        teamData,
      },
      payload,
      { attempt: job.attempt, maxAttempts: job.maxAttempts, onBusyTicket: () => { busyTicket = true } },
      { signal },
    )
    if (busyTicket) await guardTicketRedelivery(prisma, job, payload.runId)
  },
  { concurrency: runConcurrency, signal: abortSignal },
)
subscribe(GOAL_DISPATCH_TOPIC, async (job) => {
  await dispatchGoalContinuation(prisma, job.payload, deps.humanAuthorityAdmission)
}, { signal: abortSignal })
subscribe(
  RUN_COMPLETION_FOLLOWUP_TOPIC,
  async (job) => {
    const payload = RunCompletionFollowupJobPayloadSchema.parse(job.payload)
    await executeRunCompletionFollowup(
      {
        cloudBrowser,
        clientsIdentityOperation,
        decisionClient,
        deepCrm,
        deepSignalMcpIdentity,
        atRestEncryptionKeyRing: encryptionKeyRing,
        executorCommandEncryptionSecret: encryptionKeyRing,
        personalInferenceConfig: config,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        personDisplays: deps.personDisplays,
        uoaAssuranceResolver: deps.uoaAssuranceResolver,
        ledgerIdentity,
        localInferenceFrames,
        mcpSecrets,
        modelClient,
        pgListener,
        prisma,
        queueProvider,
        realtimeTransport,
        searchConfig: { modelClient, pool },
        subscriptionSecrets,
        teamData,
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribeExecutorCommandLanes(
  subscribe,
  async (job) => {
    await executeExecutorCommandJob(prisma, encryptionKeyRing, job.payload)
  },
  { signal: abortSignal },
)
subscribe(
  'orchestrate.decide',
  async (job) => {
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    await executeOrchestrateDecideJob(
      {
        modelClient, decisionClient, learnedMemory, prisma, realtimeTransport,
        humanAuthorityAdmission: deps.humanAuthorityAdmission,
        uoaAssuranceResolver: deps.uoaAssuranceResolver,
      },
      payload,
    )
  },
  { concurrency: runConcurrency, signal: abortSignal },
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
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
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
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
      ...(webPushCreds ? { webPush: webPushCreds } : {}),
    }, payload)
  },
  { signal: abortSignal },
)
subscribe(CLIENT_TASK_REMINDER_TOPIC, async job => {
  await deliverClientTaskReminder(prisma, ClientTaskReminderJobSchema.parse(job.payload))
}, { signal: abortSignal })
subscribe(
  'attention.dispatch',
  async (job) => {
    const payload = AttentionDispatchJobPayloadSchema.parse(job.payload)
    await handleAttentionDispatch(
      {
        prisma,
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
registerMessageDeliverySubscriptions(deps, webPushCreds)
subscribe(
  BUDGET_ALERT_DISPATCH_TOPIC,
  async (job) => {
    const payload = BudgetAlertDispatchJobPayloadSchema.parse(job.payload)
    await handleBudgetAlertDispatch(
      {
        prisma,
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
for (const topic of ['trigger.health-alert', 'trigger.circuit-alert']) subscribe(
  topic,
  async (job) => {
    const payload = TriggerHealthAlertJobPayloadSchema.parse(job.payload)
    await handleTriggerHealthAlert(
      {
        prisma,
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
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
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      personDisplays: deps.personDisplays,
        encryptionKeyRing,
        ...(webPushCreds ? { webPush: webPushCreds } : {}),
      },
      payload,
    )
  },
  { signal: abortSignal },
)
subscribeMemoryConsolidation(deps, learnedMemory, decisionClient)
registerContentIndexingSubscriptions(deps, ledgerSigningConfigured, decisionClient)
// Automatic team access: the same enablement flag reaches handlers and sweeps.
// docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md
const automaticMembershipEnabled = config.automaticMembership.enabled
subscribe(
  AUTOMATIC_MEMBERSHIP_PROVISION_TOPIC,
  async (job) => {
    const payload = AutomaticMembershipProvisionJobPayloadSchema.parse(job.payload)
    await executeAutomaticMembershipProvisionJob(
      { enabled: automaticMembershipEnabled, prisma, rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver } },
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
      { enabled: automaticMembershipEnabled, prisma, rosterDeps: { assuranceResolver: deps.uoaAssuranceResolver } },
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
  humanAuthorityAdmission: deps.humanAuthorityAdmission,
  fileService,
  egressPolicy: dashboardEgressPolicy,
  resolveCredential: async (ref: string) =>
    ref.startsWith('secret_dashboard_') ? dashboardSecretResolver.resolve(ref) : null,
  realtimeTransport,
}
subscribe(
  DASHBOARD_REFRESH_TOPIC,
  async (job) => {
    const payload = job.payload as { sourceId?: unknown; authorityEpochId?: unknown; attemptId?: unknown }
    if (typeof payload?.sourceId !== 'string') return
    await refreshDashboardDataSource(dashboardRefreshDeps, { sourceId: payload.sourceId,
      ...(typeof payload.authorityEpochId === 'string' ? { authorityEpochId: payload.authorityEpochId } : {}),
      ...(typeof payload.attemptId === 'string' ? { attemptId: payload.attemptId } : {}) })
  },
  { signal: abortSignal },
)
subscribe(
  'trigger.event.dispatch',
  async (job) => {
    const parsed = TriggerEventDispatchJobPayloadSchema.parse(job.payload)
    const payload = { ...parsed, eventPosition: parsed.eventPosition ?? INITIAL_TRIGGER_LAUNCH_REVISION }
    await dispatchEventTriggers(prisma, payload, {}, deps.humanAuthorityAdmission, job.id)
  },
  {
    signal: abortSignal,
  },
)
subscribe(UNTRUSTED_INPUT_TOPIC, async job => {
  await processUntrustedInput({ prisma, decisionClient, deepCrm,
    humanAuthorityAdmission: deps.humanAuthorityAdmission }, job.payload)
}, { signal: abortSignal })
subscribe(WORKFLOW_REPOSITORY_TOPIC, async job => {
  await dispatchRepositoryWorkflow(prisma, job.payload, deps.humanAuthorityAdmission)
}, { signal: abortSignal })
// Inbound webhook deliveries. The intake route verifies and acks; the fire
// happens here, on the same seam the scheduler and event dispatch use
// (docs/standards/horizontal-scaling/overview.md § 3).
subscribe(
  TRIGGER_WEBHOOK_DISPATCH_TOPIC,
  async (job) => {
    const parsed = TriggerWebhookDispatchJobPayloadSchema.parse(job.payload)
    const payload = { ...parsed, eventPosition: parsed.eventPosition ?? INITIAL_TRIGGER_LAUNCH_REVISION }
    await dispatchWebhookTrigger(prisma, payload, deps.humanAuthorityAdmission)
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
      graphVersion: payload.graphVersion,
      encryption: encryptionKeyRing,
      dispatchVersion: payload.dispatchVersion,
      humanAuthorityAdmission: deps.humanAuthorityAdmission,
      uoaAssuranceResolver: deps.uoaAssuranceResolver,
      actorContext: payload.actorContext,
      classifier: decisionClient,
      ledgerIdentity,
      prisma,
      workflowRunId: payload.workflowRunId,
    })
  },
  {
    signal: abortSignal,
  },
)
subscribe(ENVIRONMENT_WORKFLOW_SETTLE_TOPIC, async (job) => {
  const { instanceId } = ExecutionEnvironmentAllocateJobPayloadSchema.pick({ instanceId: true }).parse(job.payload)
  await reconcileAllocatedWorkflowStep(prisma, instanceId)
}, { signal: abortSignal })
for (const topic of ['execution.environment.allocate', 'execution.environment.recover-allocation']) {
  subscribe(topic, async (job) => {
    const { instanceId } = ExecutionEnvironmentAllocateJobPayloadSchema.parse(job.payload)
    await allocateExecutionEnvironmentInstance(prisma, { instanceId, runnerLabelPrefix })
  }, { signal: abortSignal })
}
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
