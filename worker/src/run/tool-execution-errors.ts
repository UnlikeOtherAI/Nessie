/** Error that must abort the owning agent run rather than become model input. */
export class FatalToolExecutionError extends Error {
  readonly fatalToolExecution = true

  constructor(message: string) {
    super(message)
    this.name = new.target.name
  }
}

export const isFatalToolExecutionError = (
  error: unknown,
): error is FatalToolExecutionError =>
  error instanceof FatalToolExecutionError
  || (
    error instanceof Error
    && (error as Error & { fatalToolExecution?: unknown }).fatalToolExecution === true
  )

/**
 * The same call again, after an earlier execution of this run reserved it and
 * stopped before recording what happened. It is answered, never re-dispatched:
 * the model is told the outcome is unknown and decides, as for the effect
 * ledger. An expected answer after a restart, so it is not reported as a fault.
 */
export class RootToolOutcomeUnknownError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RootToolOutcomeUnknownError'
  }
}

export type QueueAttempt = {
  attempt: number
  maxAttempts: number
  /** Only a refusal before taking the executor claim can defer the delivery. */
  onBusyTicket?: () => void
}

export const isFinalQueueAttempt = (attempt: QueueAttempt): boolean =>
  attempt.attempt >= attempt.maxAttempts

export const shouldRetryRunWithoutTerminalizing = (
  error: unknown,
  attempt: QueueAttempt,
): boolean => isFatalToolExecutionError(error) && !isFinalQueueAttempt(attempt)
