import type { CoreServiceContext } from '../contract'
import { SessionEndedError } from '../session/request'
import type { SessionClock } from '../session/store'

/** Whether a person can see the app now, and the time. The core only says when the first of the two changes. */
export type Front = { inFront(): boolean; clock: SessionClock }

export type Report = (error: unknown) => void

type Beat = {
  context: Pick<CoreServiceContext, 'onForeground'>
  front: Front
  report: Report
  /** Milliseconds from the end of one run to the next. */
  every: number
  /** `wanted` turns false once the pulse has stopped, or gave this run up and began another. */
  run(wanted: () => boolean): Promise<void>
  /** The app has left the front. Said once, and nothing runs until it is back. */
  leave?(): Promise<void>
}

export type Pulse = {
  /** Runs now, or as soon as the present run has ended. Nothing happens while the app is not in front. */
  again(): void
  stop(): void
}

/** A request without an answer this long is taken for lost: Android's network code never gives up by itself. */
export const LOST_AFTER_MS = 60_000

/**
 * Work that repeats while a person can see the app: at once, then every so
 * often, one run at a time. A server that cannot be reached is reported once,
 * and again only after it has answered in between.
 */
export const startPulse = ({ context, front, report, every, run, leave }: Beat): Pulse => {
  let foreground = front.inFront()
  let turn = 0
  let running = false
  let asked = false
  let failing = false
  let ended = false
  let cancel: (() => void) | undefined

  const failed = (error: unknown): void => {
    if (ended || failing || error instanceof SessionEndedError) return
    failing = true
    report(error)
  }
  const wait = (milliseconds: number): void => {
    cancel?.()
    cancel = front.clock.after(milliseconds, begin)
  }
  const done = (mine: number): void => {
    if (ended || mine !== turn) return
    running = false
    if (!foreground) return
    if (asked) begin()
    else wait(every)
  }
  function begin(): void {
    if (ended || !foreground) return
    const mine = ++turn
    running = true
    asked = false
    wait(LOST_AFTER_MS)
    const wanted = (): boolean => !ended && mine === turn
    Promise.resolve().then(() => run(wanted))
      .then(() => { if (wanted()) failing = false }, failed)
      .then(() => done(mine), report)
  }

  const stop = context.onForeground(next => {
    if (next === foreground) return
    foreground = next
    if (next) return begin()
    cancel?.()
    cancel = undefined
    if (leave) leave().catch(failed)
  })
  begin()
  return {
    again: () => {
      if (running) asked = true
      else begin()
    },
    stop: () => {
      ended = true
      cancel?.()
      stop()
    },
  }
}
