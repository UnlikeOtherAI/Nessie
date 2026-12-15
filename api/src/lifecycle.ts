/**
 * Graceful shutdown for the API process.
 *
 * Split out of `index.ts` so the entrypoint stays wiring and every file stays
 * under the 500-line cap (AGENTS.md), and so the drain itself is callable from
 * a test without installing real signal handlers.
 *
 * Node's default `SIGTERM` behaviour is to exit immediately. On a replica that
 * means in-flight requests reset mid-transaction, SSE and WebSocket clients get
 * no close frame (so they reconnect on their full backoff rather than at once),
 * and the pools plus the dedicated LISTEN client are dropped rather than
 * returned. With one replica that is a restart; with N behind a load balancer
 * it is a share of every deploy's traffic.
 */

import { flushNodeErrorReporting } from '@nessie/error-reporting/node'
import { captureApiFault } from './lib/api-faults.js'
import type { FastifyInstance } from 'fastify'

/** The slice of the realtime hub a drain needs. */
export type DrainableRealtimeHub = {
  closeLiveConnections: () => void
}

/**
 * Whether this server is going away. One object per built app, created in
 * `buildApp` and handed to the health routes through `RouteDeps` — deliberately
 * *not* a module-scope `let`: rule 1 of
 * [`docs/standards/horizontal-scaling/overview.md`](../../docs/standards/horizontal-scaling/overview.md)
 * bans module state, and the eslint ratchet that enforces it only ever shrinks.
 * Per-app is also the truthful scope: an embedder that hosts two `buildApp`
 * instances in one process drains them independently, and a test that drains
 * one app leaves the next one serving.
 */
export type LifecycleState = {
  draining: boolean
}

export const createLifecycleState = (): LifecycleState => ({ draining: false })

export const isDraining = (state: LifecycleState): boolean => state.draining

/**
 * Flip readiness to "going away" without closing anything yet.
 *
 * Exported separately from `drainApiServer` because an orchestrator that polls
 * readiness needs a window between "stop routing to me" and "sockets closed";
 * how long that window is belongs to the deployment, not to this process. One
 * way: nothing un-drains a server.
 */
export const beginDraining = (state: LifecycleState): void => {
  state.draining = true
}

/**
 * Drain and close, in the only order that terminates:
 *
 * 1. mark draining, so readiness answers 503 for anything that probes during
 *    the drain;
 * 2. end every live SSE stream and close every WebSocket with 1012 — Fastify
 *    will not do this (`forceCloseConnections` defaults to `'idle'`, which
 *    leaves in-flight requests alone, and an open stream is an in-flight
 *    request), so `app.close()` would otherwise wait for streams that only end
 *    when the client goes away;
 * 3. `app.close()`, which stops accepting and runs the registered `onClose`
 *    hooks — hub close (LISTEN client + pool), Prisma disconnect, the
 *    maintenance timers and, in local mode, the embedded worker.
 *
 * Returns once every hook has settled. The caller owns the exit code and the
 * deadline.
 */
export const drainApiServer = async (input: {
  app: FastifyInstance
  hub: DrainableRealtimeHub
  lifecycle: LifecycleState
}): Promise<void> => {
  beginDraining(input.lifecycle)
  input.hub.closeLiveConnections()
  await input.app.close()
}

export type ShutdownHandlerOptions = {
  app: FastifyInstance
  hub: DrainableRealtimeHub
  /** The same object the health routes read, so the 503 lands with the signal. */
  lifecycle: LifecycleState
  /**
   * Hard ceiling on the whole drain (`NESSIE_SHUTDOWN_TIMEOUT_MS`, default
   * 25 s). A drain that has not finished by then exits 1 rather than waiting
   * for the orchestrator's SIGKILL, so a wedged shutdown is visible as a
   * non-zero exit instead of a silent kill.
   */
  timeoutMs: number
  exit?: (code: number) => never
  log?: (message: string, error?: unknown) => void
}

const defaultExit = (code: number): never => process.exit(code)

const FALLBACK_SHUTDOWN_TIMEOUT_MS = 25_000

/**
 * A non-positive or non-finite deadline is worse than no deadline at all:
 * `setTimeout(fn, undefined)` fires on the next tick, which turns every
 * `SIGTERM` into an instant `exit(1)` with nothing drained. Observed for real
 * against a stale `@nessie/config` build, where `config.shutdownTimeoutMs` came
 * back `undefined` and the process died 67 ms after the signal. Fall back and
 * say so, rather than letting a bad number produce the worst behaviour.
 */
const resolveTimeoutMs = (
  timeoutMs: number,
  log: (message: string) => void,
): number => {
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    return timeoutMs
  }

  log(
    `shutdown timeout ${String(timeoutMs)} is not a positive number; `
      + `falling back to ${FALLBACK_SHUTDOWN_TIMEOUT_MS}ms`,
  )
  return FALLBACK_SHUTDOWN_TIMEOUT_MS
}

/**
 * Run one drain, whichever signal arrives, and exit.
 *
 * Exported for the test that drives it without real OS signals; production goes
 * through `installApiShutdownHandlers`.
 */
export const runShutdown = async (
  signal: string,
  options: ShutdownHandlerOptions,
): Promise<void> => {
  const exit = options.exit ?? defaultExit
  const log = options.log ?? ((message: string, error?: unknown) => {
    if (error) {
      console.error(`[api] ${message}`, error)
      return
    }
    console.log(`[api] ${message}`)
  })

  const timeoutMs = resolveTimeoutMs(options.timeoutMs, log)
  const endsAt = Date.now() + timeoutMs
  // Reserve time to send the timeout event even when the drain never settles.
  const flushBudget = Math.min(2000, Math.floor(timeoutMs / 2))
  let drainTimer: ReturnType<typeof setTimeout> | undefined
  const drainDeadline = new Promise<never>((_resolve, reject) => {
    drainTimer = setTimeout(() => reject(new ShutdownTimeoutError()), timeoutMs - flushBudget)
  })
  const deadline = setTimeout(() => exit(1), timeoutMs)
  let exitCode = 0
  try {
    log(`${signal} received; draining`)
    await Promise.race([
      drainApiServer({ app: options.app, hub: options.hub, lifecycle: options.lifecycle }),
      drainDeadline,
    ])
    log('drain complete')
  } catch (error) {
    exitCode = 1
    if (error instanceof ShutdownTimeoutError) {
      log(`drain exceeded its budget within the ${timeoutMs}ms shutdown deadline`, error)
      captureApiFault(error, 'shutdown', 'drain_timeout')
    } else {
      log('drain failed', error)
      captureApiFault(error, 'shutdown', 'drain_failed')
    }
  } finally {
    clearTimeout(drainTimer)
  }

  try {
    await flushNodeErrorReporting(Math.max(1, Math.min(2000, endsAt - Date.now())))
  } finally {
    clearTimeout(deadline)
    exit(exitCode)
  }
}

class ShutdownTimeoutError extends Error {}

/** Keep both signals guarded while draining and flushing. */
export const installApiShutdownHandlers = (options: ShutdownHandlerOptions): void => {
  let shuttingDown = false
  const onSignal = (signal: 'SIGTERM' | 'SIGINT'): void => {
    if (shuttingDown) return
    shuttingDown = true
    void runShutdown(signal, options)
  }
  process.on('SIGTERM', onSignal)
  process.on('SIGINT', onSignal)
}
