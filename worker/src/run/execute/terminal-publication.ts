import { parseAgentId, parseRunId } from '@nessie/schemas'
import { publishAgentStatus, publishRunUpdated, publishTaskUpdated } from './realtime.js'
import { buildScopes } from './scopes.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** A failed broadcast cannot change a committed outcome or suppress the next event. */
export const publishAfterCommit = async (runId: string, publish: () => Promise<unknown>): Promise<void> => {
  try {
    await publish()
  } catch (error) {
    console.warn('[worker] could not announce terminal state for run', runId, error)
  }
}

export const publishTerminalStatus = async (
  deps: ExecutionDependencies, context: RunContext, status: 'cancelled' | 'failed', closeStream = false,
): Promise<void> => {
  const { id: runId, threadId } = context.run
  const transport = deps.realtimeTransport
  if (closeStream) await publishAfterCommit(runId, () => transport.publishSse(threadId, 'stream.done', {
    agentId: parseAgentId(context.agent.id), runId: parseRunId(runId),
  }))
  await publishAfterCommit(runId, () => publishRunUpdated(transport, context, status))
  await publishAfterCommit(runId, () => publishTaskUpdated(transport, buildScopes(context), context.task.id, status))
}

/** A terminal run cannot reset this agent's activity on another thread. */
export const finishAgentActivity = async (
  deps: ExecutionDependencies, context: RunContext, status: 'idle' | 'error', announce = true,
): Promise<void> => {
  const { id: runId } = context.run
  await publishAfterCommit(runId, async () => {
    const result = await deps.prisma.agent.updateMany({
      where: { id: context.agent.id, runs: { none: {
        id: { not: runId }, status: { in: ['running', 'waiting_approval', 'waiting_input'] },
      } } },
      data: { status },
    })
    if (announce && result.count) {
      await publishAgentStatus(deps.realtimeTransport, context, { currentRunId: runId, status })
    }
  })
}
