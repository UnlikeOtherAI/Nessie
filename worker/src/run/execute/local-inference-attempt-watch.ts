import {
  LOCAL_INFERENCE_WAKE_CHANNEL,
  parseLocalInferenceWake,
  type LocalInferenceFrameChannel,
  type LocalInferenceRelayFrame,
  type PgListener,
} from '@nessie/runtime'

/**
 * One dispatch's wait for its attempt. Frames queue in arrival order; a
 * `leased`, `result` or `cancelled` announcement for this attempt on
 * `nessie_local_inference`, or a listener reconnect (which may have lost one),
 * makes a read of the attempt due. Nothing else does except the instants the
 * dispatch names to `wait` — the attempt's deadline and its lease expiry — so
 * no read happens on a clock of its own. `queued` is the dispatch's own insert.
 */
export type LocalInferenceAttemptWatch = {
  /** Start receiving this attempt's frames under its dispatch fence; before the attempt commits. */
  watchFrames(dispatchFence: number): void
  /** Frames received since the last call, in arrival order. */
  takeFrames(): LocalInferenceRelayFrame[]
  /**
   * Resolve `true` when a read is due — announced, reconnected, or `untilMs`
   * (epoch milliseconds) reached — and `false` when only frames arrived. Also
   * resolves when `signal` aborts; the caller checks the signal.
   */
  wait(untilMs: number, signal?: AbortSignal): Promise<boolean>
  close(): void
}

export const watchLocalInferenceAttempt = (input: {
  attemptId: string
  frames: LocalInferenceFrameChannel
  listener: PgListener
}): LocalInferenceAttemptWatch => {
  const frames: LocalInferenceRelayFrame[] = []
  let readDue = false
  let nudge: () => void = () => undefined
  let unwatchFrames: (() => void) | null = null
  const wake = (): void => nudge()

  // Subscribed before the attempt row exists, so no announcement about it can
  // precede the subscription; a channel not yet listening on this connection
  // reports through `onReconnect` once it is, which makes the same read due.
  const unsubscribe = input.listener.subscribe(LOCAL_INFERENCE_WAKE_CHANNEL, (payload) => {
    const announced = parseLocalInferenceWake(payload)
    if (announced?.attemptId !== input.attemptId || announced.event === 'queued') return
    readDue = true
    wake()
  }, {
    onReconnect: () => {
      readDue = true
      wake()
    },
  })

  return {
    watchFrames(dispatchFence) {
      unwatchFrames?.()
      unwatchFrames = input.frames.watch(input.attemptId, dispatchFence, (frame) => {
        frames.push(frame)
        wake()
      })
    },
    takeFrames: () => frames.splice(0),
    async wait(untilMs, signal) {
      let reached = Date.now() >= untilMs
      if (!readDue && !reached && frames.length === 0 && !signal?.aborted) {
        await new Promise<void>((resolve) => {
          const finish = (): void => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', finish)
            nudge = () => undefined
            resolve()
          }
          const timer = setTimeout(() => {
            reached = true
            finish()
          }, untilMs - Date.now())
          nudge = finish
          signal?.addEventListener('abort', finish, { once: true })
        })
      }
      if (!readDue && !reached && Date.now() < untilMs) return false
      readDue = false
      return true
    },
    close() {
      unwatchFrames?.()
      unwatchFrames = null
      unsubscribe()
      nudge()
    },
  }
}
