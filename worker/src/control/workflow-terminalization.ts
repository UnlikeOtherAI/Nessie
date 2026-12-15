import { captureWorkerFault } from '../instrument.js'
import { type PrismaClient } from '@prisma/client'
import { releaseNextQueuedWorkflowRun, withWorkflowOverlapLock } from '@nessie/team-admin'
import { enqueueQueueJob } from '../queue.js'
import {
  loadWorkflowGraph,
  markWorkflowRunFinished as markWorkflowRunFinishedRaw,
  markWorkflowStepRunFinished as markWorkflowStepRunFinishedRaw,
} from '../run/workflows.js'
import {
  buildWorkflowRunEventContext,
  emitWorkflowRunTerminalEvent,
  postWorkflowRunCard,
} from './workflow-run-events.js'

export type LoadedWorkflowGraph = NonNullable<Awaited<ReturnType<typeof loadWorkflowGraph>>>

// Wraps the run/workflows.js step- and run-finish primitives so every place a
// workflow run can reach a terminal state (a step failure, which always fails
// the run per computeWorkflowStepFinishTransition, or the last step
// completing) also emits the `workflow.run.completed` / `workflow.run.failed`
// system event. Safe to call from multiple sites for the same run: the
// dedupe key in emitWorkflowRunTerminalEvent collapses duplicate enqueues.
export const markWorkflowStepRunFinished = async (
  prisma: PrismaClient,
  workflow: LoadedWorkflowGraph,
  input: Parameters<typeof markWorkflowStepRunFinishedRaw>[1],
): ReturnType<typeof markWorkflowStepRunFinishedRaw> => {
  const result = await markWorkflowStepRunFinishedRaw(prisma, input).catch((error: unknown) => {
    captureWorkerFault(error, 'workflow', 'step_settlement_failed')
    throw error
  })

  // The guarded transition lost to a concurrent terminalization (cancel or a
  // sibling step failure): that transition owns the terminal event, so emit
  // nothing for a write that never landed.
  if (!result.applied) {
    return result
  }

  // W26: a `queue`-policy installation withholds follow-on runs while one is
  // active; the transition that just freed the slot releases the next one
  // (bounded depth at admission, FIFO here).
  if (!result.continueWorkflow) {
    await releaseWorkflowOverlapSlot(prisma, workflow.installation.id, workflow.run.id)
  }

  if (!input.success) {
    await emitWorkflowRunTerminalEvent(
      prisma,
      buildWorkflowRunEventContext(workflow),
      'failed',
      input.summary,
    )
    // W21: the failure card in the origin channel.
    await postWorkflowRunCard(prisma, workflow, 'failed')
  } else if (result.workflowRunCompleted) {
    await emitWorkflowRunTerminalEvent(prisma, buildWorkflowRunEventContext(workflow), 'completed')
    await postWorkflowRunCard(prisma, workflow, 'completed')
  }

  return result
}

export const markWorkflowRunFinished = async (
  prisma: PrismaClient,
  workflow: LoadedWorkflowGraph,
  input: Parameters<typeof markWorkflowRunFinishedRaw>[1],
): ReturnType<typeof markWorkflowRunFinishedRaw> => {
  const result = await markWorkflowRunFinishedRaw(prisma, input)
  if (!result.applied) {
    return result
  }
  await releaseWorkflowOverlapSlot(prisma, workflow.installation.id, workflow.run.id)
  await emitWorkflowRunTerminalEvent(
    prisma,
    buildWorkflowRunEventContext(workflow),
    input.success ? 'completed' : 'failed',
    input.summary,
  )
  await postWorkflowRunCard(prisma, workflow, input.success ? 'completed' : 'failed')
  return result
}


// W26: release one withheld pending run and enqueue its execution under the
// overlap lock, so the release cannot race a fresh admission for the same
// slot.
const releaseWorkflowOverlapSlot = async (
  prisma: PrismaClient,
  installationId: string,
  workflowRunId: string,
): Promise<void> => {
  try {
    const released = await withWorkflowOverlapLock(prisma, installationId, async (tx) => {
      const next = await releaseNextQueuedWorkflowRun(tx, installationId)
      if (next) {
        await enqueueQueueJob(tx, {
          idempotencyKey: `workflow-run:start:${next.id}`,
          payload: { workflowRunId: next.id },
          topic: 'workflow.run.execute',
        })
      }
      return next
    })
    if (released) {
      console.info(
        `[worker.workflow-overlap] released queued run ${released.id} after run ${workflowRunId} (installation ${installationId})`,
      )
    }
  } catch (error) {
    captureWorkerFault(error, 'workflow', 'overlap_release_failed')
    // A failed release must not fail the transition that already landed; the
    // withheld run is released by the next terminal transition (or stays
    // pending, diagnosable by its summary).
    console.error('[worker.workflow-overlap] release failed', error)
  }
}
