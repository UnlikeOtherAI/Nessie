import type { RunControlKind } from './execute/run-control.js'
import { noteWorkActivity, startIdleWatchdog, withWorkActivity, WorkIdleError } from './work-idle.js'

/** What a call the person interrupted answers with: not an error, not a timeout. */
export const INTERRUPTED_CALL_OUTPUT: Readonly<Record<RunControlKind, string>> = {
  stop: 'Stopped by the person before it finished.',
  pause: 'Paused by the person before it finished; it did not complete — call it again if it is still wanted.',
}

export type ToolCallGuard = {
  /** The run-scoped control signal; its Stop or Pause ends the call now. */
  runSignal?: AbortSignal
  /** The call's own deadline (an executor command's TTL, a wait's window). It wins over the idle limit. */
  timeoutMs?: number
  timeoutError: () => Error
  /** The idle limit, for a call with no deadline of its own. */
  idleLimitMs?: number
  /** What an idle cut-off names: the tool. */
  subject: string
}

/**
 * Run one call until the first of: its result, its own deadline, the idle
 * limit passing with no sign of life, or the person's Stop or Pause. Every
 * ending but the result settles the verdict first and only then aborts the
 * call's signal — an executor that fails synchronously on abort would
 * otherwise win with its own abort error — so the far side is told (an MCP
 * request sends its cancellation, a sub-agent stops at its next boundary)
 * without anything waiting for it to answer. A run already stopped or paused
 * never dispatches the call at all.
 */
export const guardToolCall = async <T>(
  guard: ToolCallGuard,
  execute: (signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  const controller = new AbortController()
  const cleanups: Array<() => void> = []
  // A call starting or ending is a sign of life of whatever call encloses it.
  noteWorkActivity()
  try {
    return await new Promise<T>((resolve, reject) => {
      const end = (error: unknown): void => {
        reject(error)
        controller.abort(error)
      }
      const interrupted = (): void => end(guard.runSignal?.reason)
      if (guard.runSignal) {
        if (guard.runSignal.aborted) {
          interrupted()
          return
        }
        guard.runSignal.addEventListener('abort', interrupted, { once: true })
        cleanups.push(() => guard.runSignal?.removeEventListener('abort', interrupted))
      }
      if (guard.timeoutMs !== undefined) {
        const timer = setTimeout(() => end(guard.timeoutError()), guard.timeoutMs)
        cleanups.push(() => clearTimeout(timer))
      }
      let touch = (): void => undefined
      if (guard.idleLimitMs !== undefined) {
        const limitMs = guard.idleLimitMs
        const watchdog = startIdleWatchdog(limitMs, () => end(new WorkIdleError(guard.subject, limitMs)))
        touch = watchdog.touch
        cleanups.push(watchdog.dispose)
      }
      withWorkActivity(touch, () => execute(controller.signal)).then(resolve, reject)
    })
  } finally {
    for (const cleanup of cleanups) cleanup()
    noteWorkActivity()
  }
}
