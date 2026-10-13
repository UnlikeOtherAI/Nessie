import { AsyncLocalStorage } from 'node:async_hooks'

/** Node's longest single timer; a longer limit re-arms on the way. */
const MAX_TIMER_MS = 2_147_483_647

/**
 * Work that showed no sign of life for the whole idle limit
 * (`WORK_IDLE_LIMIT_MS`, `@nessie/runtime`). `subject` is what was waited on —
 * the tool's name, or the model's — and the run's failure notice names it.
 */
export class WorkIdleError extends Error {
  override readonly name = 'WorkIdleError'

  constructor(readonly subject: string, readonly idleMs: number) {
    super(`${subject} showed no sign of life for ${idleMs}ms`)
  }

  /** The limit in whole minutes, as the notice says it; never below one. */
  get minutes(): number {
    return Math.max(1, Math.round(this.idleMs / 60_000))
  }
}

export type IdleWatchdog = {
  /** A sign of life: the wait starts again from now. */
  touch: () => void
  dispose: () => void
}

/**
 * Call `onIdle` once `limitMs` pass without a `touch`. There is no total: every
 * touch restarts the wait. A touch only moves the last sign of life; the one
 * timer re-arms for whatever remains when it fires, so a stream of deltas costs
 * no timer churn.
 */
export const startIdleWatchdog = (limitMs: number, onIdle: () => void): IdleWatchdog => {
  let lastLife = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false
  const arm = (): void => {
    if (done) return
    const remainingMs = lastLife + limitMs - Date.now()
    if (remainingMs <= 0) {
      done = true
      onIdle()
      return
    }
    timer = setTimeout(arm, Math.min(remainingMs, MAX_TIMER_MS))
    timer.unref?.()
  }
  arm()
  return {
    touch: () => { lastLife = Date.now() },
    dispose: () => {
      done = true
      if (timer) clearTimeout(timer)
    },
  }
}

// Which idle waits enclose the running work. Deliberately execution-scoped,
// like `collectToolOriginalOutputs`: a seam that sees a sign of life (a tool's
// own progress line, a sub-agent's call finishing) need not know which tool
// call, or which nesting of them, it belongs to.
const activity = new AsyncLocalStorage<() => void>()

/** A sign of life from the work running here; restarts every idle wait enclosing it. */
export const noteWorkActivity = (): void => {
  activity.getStore()?.()
}

/**
 * Run `work` so its signs of life reach `touch` and, through it, every wait
 * that encloses this one: a sub-agent busy inside a delegate call keeps the
 * outer call alive too.
 */
export const withWorkActivity = <T>(touch: () => void, work: () => Promise<T>): Promise<T> => {
  const enclosing = activity.getStore()
  return activity.run(() => {
    touch()
    enclosing?.()
  }, work)
}
