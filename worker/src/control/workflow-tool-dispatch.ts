import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureWorkerFault, captureWorkerRemoteFault } from '../instrument.js'
import { executeWorkflowBuiltinTool } from '../run/workflow-builtin-tools.js'
import {
  claimWorkflowToolStep,
  heartbeatWorkflowStepLease,
  WORKFLOW_STEP_LEASE_HEARTBEAT_MS,
} from '../run/workflows.js'
import { stripWorkflowDesignerConfig } from './workflow-bindings.js'
import { markWorkflowStepRunFinished, type LoadedWorkflowGraph } from './workflow-terminalization.js'

export const dispatchWorkflowToolStep = async (
  prisma: PrismaClient,
  workflow: LoadedWorkflowGraph,
  input: {
    actorContext: AuthorizedActionContext
    ledgerIdentity: LedgerIdentityService | null
    stepInput: Record<string, unknown>
    stepRunId: string
  },
): Promise<boolean> => {
  const { actorContext, ledgerIdentity, stepInput, stepRunId } = input
  const workflowRunId = workflow.run.id
  const toolName = typeof stepInput['toolName'] === 'string' ? stepInput['toolName'].trim() : ''
  const toolArgs = Object.fromEntries(
    Object.entries(stripWorkflowDesignerConfig(stepInput)).filter(([key]) => key !== 'toolName'),
  )
  const ownerId = randomUUID()
  const claim = await claimWorkflowToolStep(prisma, {
    input: stepInput,
    ownerId,
    output: { input: toolArgs, toolName },
    stepRunId,
    workflowRunId,
  }).catch((error: unknown) => {
    captureWorkerFault(error, 'workflow', 'step_claim_failed')
    throw error
  })
  if (!claim) return false

  const ownership = new AbortController()
  const lost = new Promise<null>((resolve) => {
    ownership.signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  let renewing = false
  const heartbeat = setInterval(() => {
    if (renewing || ownership.signal.aborted) return
    renewing = true
    void heartbeatWorkflowStepLease(prisma, { ownerId, stepRunId })
      .then((renewed) => {
        if (renewed) return
        ownership.abort()
      })
      .catch((error: unknown) => {
        captureWorkerFault(error, 'workflow', 'step_heartbeat_failed')
      })
      .finally(() => { renewing = false })
  }, WORKFLOW_STEP_LEASE_HEARTBEAT_MS)
  heartbeat.unref()

  try {
    const dispatch = toolName ? executeWorkflowBuiltinTool(toolName, toolArgs, {
      actorContext,
      ledgerIdentity,
      organizationId: workflow.run.organizationId,
      prisma,
      signal: ownership.signal,
      workflowInstallationId: workflow.installation.id,
      workflowRunId,
      workflowStepRunId: stepRunId,
      installationChannelId: workflow.installation.channelId,
      workflowRunAttempt: workflow.run.attempt,
    }).catch((error: unknown) => {
      if (!ownership.signal.aborted) captureWorkerRemoteFault(error, 'workflow', 'step_tool_failed')
      return {
        success: false,
        summary: error instanceof Error ? error.message : 'Workflow tool call failed.',
        output: undefined,
      }
    }) : Promise.resolve({
      success: false, summary: 'Tool call step requires toolName.', output: undefined,
    })
    const result = await Promise.race([dispatch, lost])
    if (!result || ownership.signal.aborted) return false

    const settlement = await markWorkflowStepRunFinished(prisma, workflow, {
      fence: { ownerId },
      ...(result.output ? { output: { result: result.output, toolName } } : {}),
      stepRunId,
      success: result.success,
      summary: result.summary,
      workflowRunId,
    })
    return settlement.continueWorkflow
  } finally {
    clearInterval(heartbeat)
  }
}
