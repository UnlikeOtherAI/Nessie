import type { Prisma, PrismaClient } from '@prisma/client'

import { enqueueQueueJob } from '@nessie/db'
import { loadWorkflowExecutionActorContext } from '@nessie/team-admin'
import {
  buildWorkflowRunEventContext,
  emitWorkflowRunTerminalEvent,
  postWorkflowRunCard,
  type WorkflowGraphForEvents,
} from '../control/workflow-run-events.js'
import {
  markWorkflowRunFinished as markWorkflowRunFinishedRaw,
  markWorkflowStepRunFinished as markWorkflowStepRunFinishedRaw,
  withWorkflowTransaction,
  type WorkflowStepFinishResult,
} from './workflows.js'

type Db = PrismaClient | Prisma.TransactionClient

const publishTerminal = async (tx: Prisma.TransactionClient, workflow: WorkflowGraphForEvents,
  success: boolean, summary?: string) => {
  const status = success ? 'completed' : 'failed'
  await emitWorkflowRunTerminalEvent(tx, buildWorkflowRunEventContext(workflow), status, summary)
  await postWorkflowRunCard(tx, workflow, status)
}

export const finishWorkflowStepRun = (
  db: Db,
  workflow: WorkflowGraphForEvents,
  input: Parameters<typeof markWorkflowStepRunFinishedRaw>[1],
  enqueueContinuation = false,
): Promise<WorkflowStepFinishResult> => withWorkflowTransaction(db, async (tx) => {
  const result = await markWorkflowStepRunFinishedRaw(tx, input)
  if (!result.applied) return result
  if (!result.continueWorkflow) {
    await publishTerminal(tx, workflow, input.success, input.summary)
  } else if (enqueueContinuation) {
    const workflowRunId = workflow.run.id
    await enqueueQueueJob(tx, {
      idempotencyKey: `workflow-run:continue:${workflowRunId}:${input.stepRunId}`,
      payload: { actorContext: await loadWorkflowExecutionActorContext(tx, workflowRunId), workflowRunId },
      topic: 'workflow.run.execute',
    })
  }
  return result
})

export const finishWorkflowRun = (
  db: Db,
  workflow: WorkflowGraphForEvents,
  input: Parameters<typeof markWorkflowRunFinishedRaw>[1],
): Promise<{ applied: boolean }> => withWorkflowTransaction(db, async (tx) => {
  const result = await markWorkflowRunFinishedRaw(tx, input)
  if (result.applied) await publishTerminal(tx, workflow, input.success, input.summary)
  return result
})
