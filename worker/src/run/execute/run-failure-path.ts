import { captureWorkerFault, remoteFaultStatus } from '../../instrument.js'
import { isInferenceAbortedError } from '../inference-abort.js'
import {
  markAmbiguousDeepWaterHandoffRecoveryNeeded,
  markDeepWaterHandoffRecoveryNeeded,
  QueueRetryAfterError,
  providerFailureDetails,
  type DeepWaterHandoffRunLocator,
  type InvocationRecord,
} from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import {
  DeepWaterHandoffFatalError,
  type DeepWaterHandoffGuard,
} from '../deepwater-handoff-guard.js'
import { promoteUnresolvedDeepWaterHandoffError } from '../deepwater-handoff-failure.js'
import {
  isFinalQueueAttempt,
  shouldRetryRunWithoutTerminalizing,
  type QueueAttempt,
} from '../tool-execution-errors.js'
import type { DocumentStreamRecorder } from './document-stream.js'
import type { AgentPresenceRegistry } from '../pa-tools/collaboration-presence-registry.js'
import { handleRunExecutionFailure } from './failure.js'
import { waitForProvider } from './provider-wait.js'
import { tellLongProviderWait } from './provider-wait-notice.js'
import { RunDrainedError } from '../loop-resume.js'
import { RunFencedError } from './lifecycle.js'
import { RunInvocationFencedError } from '@nessie/team-admin'
import { persistInvocationLedgerEvents } from '../inference.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import { armTicketWorkCheckBack, recordTicketWorkRunSpend } from './ticket-work-setup.js'
import { ExplicitGoalIntentAdmissionError } from './explicit-goal-intent.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'

/** Finish a failed run, or rethrow unchanged when its queue retry should own it. */
export const handleRunFailurePath = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    caughtError: unknown
    deepWaterHandoffGuard: DeepWaterHandoffGuard | null
    documentStream: DocumentStreamRecorder
    handoffLocator: DeepWaterHandoffRunLocator | null
    invocations: InvocationRecord[]
    planContext: RunPlanContext | null
    presence: AgentPresenceRegistry
    queueAttempt: QueueAttempt
    streamStarted: boolean
    stopStats?: import('./budget-stop.js').BudgetStopStats
    thinkingRecorder: ThinkingRecorder
  },
): Promise<'cancelled'> => {
  // Being fenced out is not this run failing — it is this executor losing it.
  // Nothing is written: no terminal status, no in-channel failure notice, no
  // ledger events, no handoff recovery marker. The executor that holds the run
  // owns every one of those. Rethrown unchanged so the job handler can ack.
  // (The recorders are closed by the run job's own `finally`.)
  if (input.caughtError instanceof RunFencedError) throw input.caughtError
  if (input.caughtError instanceof RunInvocationFencedError) throw new RunFencedError(input.caughtError.runId)

  // Nor is a drain this run failing — it is this worker stopping. The crash
  // checkpoint is already durable, so the run keeps its `running` status and
  // its executor claim is handed back; the job handler nacks and the next
  // worker resumes it from the checkpoint. Writing a failure notice here would
  // announce a shutdown to the thread as if the work had gone wrong.
  if (input.caughtError instanceof RunDrainedError) throw input.caughtError

  // The success transaction may have committed while its acknowledgement was
  // lost, and even the durable readback was unavailable. Retry that uncertainty
  // without publishing or persisting any failure side effects.
  if (input.caughtError instanceof QueueRetryAfterError) throw input.caughtError

  // Nor is an overloaded model service: the run waits for it with a growing
  // delay and resumes from its crash checkpoint, writing no failure. After two
  // hours of waiting the person is told once, and the run keeps waiting.
  const providerWait = await waitForProvider(deps.prisma, { error: input.caughtError,
    queueAttempt: input.queueAttempt, runId: context.run.id, taskId: context.task.id,
    tellLongWait: () => tellLongProviderWait(deps, payload, context) })
  if (providerWait) throw providerWait

  await input.thinkingRecorder.close()
  await input.documentStream.finalizeOutstanding('run_failed')
  await input.documentStream.close()
  await input.presence.leaveAll()
  const error = promoteUnresolvedDeepWaterHandoffError(
    input.caughtError,
    input.deepWaterHandoffGuard,
  )
  if (shouldRetryRunWithoutTerminalizing(error, input.queueAttempt)) throw error
  const outcome = await handleRunExecutionFailure(deps, payload, context, {
    error,
    planContext: input.planContext,
    streamStarted: input.streamStarted,
    invocations: input.invocations,
    ...(input.stopStats ? { stopStats: input.stopStats } : {}),
    onFailureCommitted: () => recordFailedAttempt(deps, payload, context, input, error),
    ...(error instanceof ExplicitGoalIntentAdmissionError ? { terminalMessage: error.message } : {}),
  })
  if (outcome === 'cancelled') return outcome
  throw error
}

const recordFailedAttempt = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  input: Parameters<typeof handleRunFailurePath>[3], error: unknown,
): Promise<void> => {
  const status = providerFailureDetails(input.caughtError)?.statusCode ?? remoteFaultStatus(input.caughtError)
  if (status !== undefined && status >= 500 && status <= 599 && !isInferenceAbortedError(input.caughtError)) {
    captureWorkerFault(new Error('Upstream run retries exhausted'), 'run', 'terminal_upstream_5xx')
  }
  if (
    isFinalQueueAttempt(input.queueAttempt)
    && error instanceof DeepWaterHandoffFatalError
    && input.handoffLocator
  ) {
    if (error.handoffRunId) {
      await markDeepWaterHandoffRecoveryNeeded(deps.prisma, {
        ...input.handoffLocator,
        runId: error.handoffRunId,
      })
    } else {
      await markAmbiguousDeepWaterHandoffRecoveryNeeded(deps.prisma, input.handoffLocator)
    }
  }
  if (input.invocations.length > 0) {
    try {
      await persistInvocationLedgerEvents(deps.prisma, {
        actorContext: payload.actorContext,
        agentId: context.agent.id,
        invocations: input.invocations,
        runId: context.run.id,
      })
      await recordTicketWorkRunSpend(deps.prisma, { actorContext: payload.actorContext, runId: context.run.id })
    } catch (ledgerError) {
      captureWorkerFault(ledgerError, 'usage_ledger', 'failed_run_spend_write_failed')
      console.error(
        '[worker] failed to persist ledger events for failed run',
        context.run.id,
        ledgerError,
      )
    }
  }
  // A failed run still leaves the ticket assigned, also one that never reached the model: check it within the hour.
  await armTicketWorkCheckBack(deps.prisma, { actorContext: payload.actorContext, runId: context.run.id })
  // A supervised member's run that failed: what it judged still counts, and a
  // run that judged nothing is a failed check for the next run to catch up.
  if (context.supervision) {
    await context.supervision.recordFailedRun().catch((supervisionError: unknown) => {
      console.error('[worker] failed to record the supervision check of a failed run', context.run.id, supervisionError)
    })
  }
}
