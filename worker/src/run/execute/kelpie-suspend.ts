import type { InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { createKelpieResumeHook } from '../../checkpoint-admission.js'
import type { LoopResult } from '../agentic-loop.js'
import type { RunInference } from './run-inference.js'
import { applySuspendedState, persistSuspensionCheckpoint } from './run-suspend.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/** Machine work keeps its task in progress and consumes no inference while waiting. */
export const suspendRunForKelpie = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  input: { jobId: string; goal: string; inference: RunInference; invocations: InvocationRecord[];
    loopResult: LoopResult; responseText: string; priorGeneration: number },
): Promise<void> => {
  await persistSuspensionCheckpoint(deps, context, {
    eventPayload: { kelpieJobId: input.jobId }, reason: 'kelpie_result',
    workingNote: `Kelpie job ${input.jobId} is collecting a result on the selected device. `
      + 'Its prepared result read will run on continuation. Continue the original request from that evidence; '
      + 'do not repeat the submitted action or switch the selected browser.',
    goal: input.goal, inference: input.inference, invocationSink: input.invocations,
    lastAssistantText: input.responseText, messages: input.loopResult.messages,
    priorGeneration: input.priorGeneration,
  })
  await applySuspendedState(deps, payload, context, {
    agentStatus: 'waiting_input', runStatus: 'waiting_input', taskStatus: 'in_progress',
    invocations: input.loopResult.invocations,
  })
  // Admission already reserved this waiter: a process loss here is recovered by the sweep.
  const owner = createKelpieResumeHook(deps.prisma, { humanAuthority: deps.humanAuthorityAdmission })
  const wake = await owner.prepare!(input.jobId)
  await deps.prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<import('@nessie/runtime/kelpie').KelpieJobRecord[]>`
      SELECT * FROM kelpie_jobs WHERE id = ${input.jobId}::uuid`
    if (rows[0]) await wake(tx, rows[0])
  }, { timeout: 20_000 })
}
