import {
  DEEPSIGNAL_INSIGHT_FANOUT_TOPIC,
  DeepSignalInsightFanoutJobPayloadSchema,
  ExecutionEnvironmentAllocateJobPayloadSchema,
  ExecutionEnvironmentTerminateJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema,
  TRIGGER_WEBHOOK_DISPATCH_TOPIC,
  TriggerWebhookDispatchJobPayloadSchema,
  WorkflowRunExecuteJobPayloadSchema,
} from '@nessie/schemas'
import { DASHBOARD_REFRESH_TOPIC } from '@nessie/dashboard'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { refreshDashboardDataSource } from './control/dashboard-refresh.js'
import { runDeepSignalInsightFanout } from './control/deepsignal-insight.js'
import { allocateExecutionEnvironmentInstance, terminateExecutionEnvironmentInstance } from './control/execution.js'
import { dispatchEventTriggers, dispatchWebhookTrigger } from './control/triggers.js'
import { executeWorkflowRun } from './control/workflows.js'
import { finishWorkflowEnvironment, WORKFLOW_ENVIRONMENT_FINISH_TOPIC,
  WorkflowEnvironmentFinishPayloadSchema } from './control/execution/workflow-environment-finish.js'
import type { WorkerCoreSubscriptionDeps } from './worker-runtime-types.js'

export const registerAutomationSubscriptions = (deps: WorkerCoreSubscriptionDeps): void => {
  const {
    abortSignal, config, encryptionKeyRing, fileService, ledgerIdentity, prisma, realtimeTransport,
    dispatchRuntime, subscribe,
  } = deps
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
  WORKFLOW_ENVIRONMENT_FINISH_TOPIC,
  async (job) => {
    await finishWorkflowEnvironment(prisma, WorkflowEnvironmentFinishPayloadSchema.parse(job.payload))
  },
  { signal: abortSignal },
)
subscribe(
  'execution.environment.allocate',
  async (job) => {
    const payload = ExecutionEnvironmentAllocateJobPayloadSchema.parse(job.payload)
    await allocateExecutionEnvironmentInstance(prisma, {
      instanceId: payload.instanceId,
      dispatchRuntime,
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
}
