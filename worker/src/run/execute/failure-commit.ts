import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import { stopReturningRun } from '../delegation/stop-return.js'
import { finishUnstartedStop } from './cancel-stop.js'
import { commitRunExit, RunFencedError } from './lifecycle.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Both an unavailable model and a thrown error can arrive before the normal
 * claim. Bind the decision to the pickup or the held token before any notice,
 * subscription health change, handoff failure, or other failure effect.
 */
export const commitRunFailure = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  beforeFailure?: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<boolean> => {
  if (await stopReturningRun(deps, context, 'failed')) return true
  const result = await commitRunExit(deps.prisma, {
    runId: context.run.id, taskId: context.task.id, kind: 'failure',
    ...(beforeFailure ? { beforeFailure } : {}),
    ...(context.recoverFromToken !== undefined ? { recoverFromToken: context.recoverFromToken } : {}),
  }, deps.realtimeTransport)
  if (!result) throw new RunFencedError(context.run.id)
  if (result.status === 'failed') return true
  await finishUnstartedStop(deps, payload, context)
  return false
}
