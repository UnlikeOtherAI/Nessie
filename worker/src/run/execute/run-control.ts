import type { PrismaClient } from '@prisma/client'

const POLL_INTERVAL_MS = 1_000

/** What a person asked of a working run: Stop abandons it, Pause keeps its place. */
export type RunControlKind = 'stop' | 'pause'

/**
 * The reason the run-scoped signal carries. A call it aborted was interrupted
 * by the person, whatever the call itself threw on the way out: never a
 * failure, a timeout or a reason to retry.
 */
export class RunInterruption extends Error {
  override readonly name = 'RunInterruption'

  constructor(readonly kind: RunControlKind) {
    super(kind === 'stop' ? 'Stopped by the person' : 'Paused by the person')
  }
}

/** A signal's interruption, or one proved by a command receipt and the run's durable control flags. */
export const runInterruptionOf = (signal: AbortSignal | undefined, error?: unknown): RunInterruption | null =>
  signal?.aborted && signal.reason instanceof RunInterruption ? signal.reason
    : error instanceof RunInterruption ? error : null

export type RunControlWatch = {
  /** Aborted by Stop/Pause or by the run's fixed deadline, with the respective reason. */
  readonly signal: AbortSignal
  /**
   * The signal while the loop executes, and undefined once `dispose` ran: the
   * paused run's own handover (its checkpoint note) is the answer to the
   * Pause, so nothing after the loop listens to it.
   */
  current: () => AbortSignal | undefined
  dispose: () => void
}

/**
 * One watch per executing run. The loop reads `cancelRequestedAt` and
 * `pauseRequestedAt` only at its boundaries, so a call that never answers held
 * the run — and Stop and Pause with it — for as long as it hung (an hour, on
 * 2026-10-12). This polls both flags in one read on its own one-second timer,
 * never inside a provider's read loop where an awaited query would throttle
 * the stream it watches, and aborts one run-scoped signal that every tool call
 * and every inference call listens to. The boundary checks stay: they read the
 * same flags and find the run already stopping. Stop wins over a pause pressed
 * as well, exactly as at the boundaries.
 */
export const watchRunControl = (
  prisma: PrismaClient, runId: string, deadline?: { at: Date; reason: Error },
): RunControlWatch => {
  const controller = new AbortController()
  let disposed = false
  let checking = false
  const deadlineTimer = deadline ? setTimeout(() => {
    clearInterval(timer)
    controller.abort(deadline.reason)
  }, Math.max(0, deadline.at.getTime() - Date.now())) : undefined
  deadlineTimer?.unref?.()
  const timer = setInterval(() => {
    if (disposed || checking) return
    checking = true
    // Started inside the promise chain, so a client without the delegate (a
    // narrow fake) rejects here instead of throwing out of the timer.
    void Promise.resolve()
      .then(() => prisma.run.findUnique({
        select: { cancelRequestedAt: true, pauseRequestedAt: true }, where: { id: runId },
      }))
      .then((row) => {
        if (disposed || controller.signal.aborted) return
        const kind: RunControlKind | null = row?.cancelRequestedAt ? 'stop' : row?.pauseRequestedAt ? 'pause' : null
        if (!kind) return
        clearInterval(timer)
        clearTimeout(deadlineTimer)
        controller.abort(new RunInterruption(kind))
      })
      .catch(() => undefined)
      .finally(() => { checking = false })
  }, POLL_INTERVAL_MS)
  timer.unref?.()
  return {
    signal: controller.signal,
    current: () => disposed ? undefined : controller.signal,
    dispose: () => {
      disposed = true
      clearInterval(timer)
      clearTimeout(deadlineTimer)
    },
  }
}
