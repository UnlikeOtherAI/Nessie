// One inference call plus its classified provider-error recovery.
//
// Split out of the agentic loop because it is a closed concern: it owns no loop
// state, only the transcript it may have to shrink and the run's shared retry
// budget. The loop calls it once per iteration and reads the result.

import type { InferenceResult, ProviderMessage } from '@nessie/runtime'
import { captureWorkerRemoteFault, remoteFaultStatus } from '../instrument.js'
import { classifyError, resolveRecovery, type RetryBudget } from './error-classification.js'
import { isInferenceAbortedError } from './inference-abort.js'

const MAX_ATTEMPTS = 3
// The real window is a provider maximum: two condensations that still leave
// the request too large mean it cannot fit at all.
const MAX_OVERFLOW_RECOVERIES = 2

export const callInferenceWithRetry = async <Result extends InferenceResult>(
  messages: ProviderMessage[],
  runInference: (msgs: ProviderMessage[]) => Promise<Result>,
  retryBudget: RetryBudget,
  /**
   * The request was larger than the model's real window: the caller saves the
   * run's work log and plan and condenses with its note, in place, before the
   * same call is asked again. Never a silent trim.
   */
  recoverOverflow: () => Promise<void>,
): Promise<Result> => {
  let lastError: unknown
  let overflowRecoveries = 0

  for (let attempt = 0; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await runInference(messages)
    } catch (error) {
      lastError = error
      // A deliberate abort is not a failure to recover from: retrying would
      // re-run the generation the user just cancelled, and surfacing it as
      // text would deliver an apology as the run's answer.
      if (isInferenceAbortedError(error)) {
        throw error
      }
      // A personal attempt its computer accepted, with an unknown outcome, is not
      // sent again: the computer may still be working on it. Root run usage that
      // could not be counted is metering only and never stops a retry.
      if (error instanceof Error
        && (error as Error & { rootInferenceUsageUnknown?: boolean }).rootInferenceUsageUnknown) throw error
      const reason = classifyError(error)
      const recovery = resolveRecovery(reason, attempt, retryBudget)

      if (recovery.action === 'retry') {
        retryBudget.remaining -= 1
        await new Promise((resolve) => setTimeout(resolve, recovery.delayMs))
        continue
      }

      if (recovery.action === 'compact_and_retry') {
        // The provider, or the pre-dispatch capacity check, found the request
        // larger than the real window even though the run condenses before it
        // gets there. Credit exhaustion never reaches here: it classifies first
        // and fails the run as funding admission requires.
        if (overflowRecoveries >= MAX_OVERFLOW_RECOVERIES) {
          throw new Error('Context overflow: unable to compact messages further')
        }
        overflowRecoveries += 1
        await recoverOverflow()
        continue
      }

      if (recovery.action === 'fail_run') {
        throw error
      }

      if (recovery.action === 'surface_error') {
        const status = remoteFaultStatus(error)
        if (status !== undefined && status >= 500 && status <= 599) {
          captureWorkerRemoteFault(error, 'run', 'terminal_upstream_5xx')
        } else if (reason === 'transient' || reason === 'timeout' || reason === 'overloaded' || reason === 'format') {
          captureWorkerRemoteFault(error, 'run', 'inference_recovery_exhausted')
        }
        throw error
      }

      throw error
    }
  }

  throw lastError
}
