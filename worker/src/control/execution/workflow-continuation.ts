import { enqueueQueueJob } from '@nessie/db'
import { type Prisma, type PrismaClient } from '@prisma/client'
import { loadWorkflowGraph } from '../../run/workflows.js'
import { finishWorkflowStepRun } from '../../run/workflow-step-finish.js'
import { asObject } from './stored-json.js'
import type { WorkflowInstanceState, WorkflowLinkedInstance } from './types.js'

export const maybeContinueWorkflowForInstance = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    instance: WorkflowLinkedInstance
    output?: Record<string, unknown>
    success: boolean
    summary?: string
  },
): Promise<void> => {
  if (!input.instance.workflowRunId || !input.instance.workflowStepRunId) {
    return
  }

  const workflow = await loadWorkflowGraph(prisma, input.instance.workflowRunId)
  if (!workflow) {
    return
  }

  // Finish through the emitting seam so an asynchronous environment step
  // that terminalizes the run fires workflow.run.completed / .failed.
  // `applied: false` (concurrent terminalization) also reports
  // continueWorkflow: false, so the continuation enqueue stays skipped.
  await finishWorkflowStepRun(prisma, workflow, {
    output: input.output,
    stepRunId: input.instance.workflowStepRunId,
    success: input.success,
    summary: input.summary,
    workflowRunId: input.instance.workflowRunId,
  }, true)
}

export const buildWorkflowInstanceOutput = (input: {
  errorMessage?: string | null
  instanceId: string
  metadata?: unknown
  providerInstanceRef?: string | null
  status: string
}): Record<string, unknown> => ({
  environmentInstanceId: input.instanceId,
  status: input.status,
  ...(input.providerInstanceRef ? { providerInstanceRef: input.providerInstanceRef } : {}),
  ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
  ...asObject(input.metadata),
})

export const loadWorkflowInstanceState = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  instanceId: string,
): Promise<WorkflowInstanceState | null> =>
  prisma.executionEnvironmentInstance.findUnique({
    where: { id: instanceId },
    select: {
      agentId: true,
      channelId: true,
      errorMessage: true,
      id: true,
      launchedByActorId: true,
      launchedByActorType: true,
      metadata: true,
      organizationId: true,
      projectId: true,
      providerInstanceRef: true,
      readyAt: true,
      runId: true,
      status: true,
      teamId: true,
      workflowRunId: true,
      workflowStepRunId: true,
    },
  })

export const ENVIRONMENT_WORKFLOW_SETTLE_TOPIC = 'workflow.environment.settle'

export const enqueueEnvironmentWorkflowSettlement = async (
  tx: Prisma.TransactionClient, instance: WorkflowLinkedInstance, output?: Record<string, unknown>,
): Promise<void> => {
  if (instance.workflowStepRunId && instance.workflowRunId) {
    await enqueueQueueJob(tx, {
      idempotencyKey: `workflow-environment-settle:${instance.id}`,
      topic: ENVIRONMENT_WORKFLOW_SETTLE_TOPIC, payload: { instanceId: instance.id, output },
    })
  }
}

export const reconcileAllocatedWorkflowStep = async (prisma: PrismaClient, instanceId: string): Promise<void> => {
  const instance = await loadWorkflowInstanceState(prisma, instanceId)
  if (!instance?.workflowRunId || !instance.workflowStepRunId) return
  if (instance.status === 'pending' || instance.status === 'provisioning') return

  const job = await prisma.queueJob.findUnique({
    where: { idempotencyKey: `workflow-environment-settle:${instanceId}` }, select: { payload: true },
  })
  const receipt = asObject(asObject(job?.payload)['output'])
  const hasReceipt = receipt.environmentInstanceId === instanceId && (receipt.status === 'ready' || receipt.status === 'terminated')
  // A later termination cannot retract a committed allocation. Older rows
  // have the provider reference and timestamp but no queued output snapshot.
  const ready = instance.status === 'ready' || Boolean(instance.readyAt)
  const completedJob = instance.status === 'terminated' && instance.providerInstanceRef?.startsWith('gcloud:function:')
    && !asObject(instance.metadata)['terminatedBy'] && !instance.errorMessage
  const success = hasReceipt || ready || Boolean(completedJob)
  const status = hasReceipt ? receipt.status : ready ? 'ready' : instance.status
  const output = hasReceipt ? receipt : buildWorkflowInstanceOutput({ ...instance, instanceId, status: String(status) })
  const summary = success
    ? (status === 'ready' ? 'Execution environment is ready.' : 'Execution environment completed and terminated.')
    : instance.errorMessage ?? 'Execution environment was terminated.'
  await maybeContinueWorkflowForInstance(prisma, { instance, output, success, summary })
}
