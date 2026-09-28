import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { InvocationRecord } from '@nessie/runtime'
import {
  applySuspendedState, persistSuspensionCheckpoint, postSuspensionNotice,
} from './run-suspend.js'
import type { RunInference } from './run-inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { LoopResult } from '../agentic-loop.js'

/** The block row is the server-authored resume key; the checkpoint preserves unfinished reasoning. */
export const suspendRunForOutcomeAccess = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    accessBlockId: string
    goal: string
    inference: RunInference
    invocationSink: InvocationRecord[]
    loopResult: LoopResult
    responseText: string
    priorGeneration: number
  },
): Promise<void> => {
  const block = await deps.prisma.outcomeJobAccessBlock.findFirstOrThrow({
    where: { id: input.accessBlockId, runId: context.run.id, agentId: context.agent.id,
      outcomeJobId: context.run.outcomeJobId ?? undefined, status: 'waiting' },
    select: { id: true, operation: true, operationKey: true, resourceRef: true },
  })
  await persistSuspensionCheckpoint(deps, context, {
    eventPayload: { blockId: block.id, operationKey: block.operationKey },
    goal: input.goal,
    inference: input.inference,
    invocationSink: input.invocationSink,
    lastAssistantText: input.responseText,
    messages: input.loopResult.messages,
    priorGeneration: input.priorGeneration,
    reason: 'access_required',
  })
  await postSuspensionNotice(deps, context, {
    content: `Waiting for access to ${block.resourceRef} before ${block.operation}. `
      + 'The job retains this unfinished step and will resume only after the live grant is verified.',
  })
  await applySuspendedState(deps, payload, context, {
    agentStatus: 'waiting_input',
    invocations: input.loopResult.invocations,
    runStatus: 'waiting_input',
  })
}
