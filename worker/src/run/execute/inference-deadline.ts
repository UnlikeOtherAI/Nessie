const MAX_TIMER_MS = 2_147_483_647

/** Finite technical deadlines can exceed Node's single-timer range. */
export const createInferenceDeadline = (durationMs: number): { signal: AbortSignal; dispose: () => void } => {
  const controller = new AbortController()
  const expiresAt = Date.now() + durationMs
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    const remainingMs = expiresAt - Date.now()
    if (remainingMs <= 0) {
      controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      return
    }
    timer = setTimeout(arm, Math.min(remainingMs, MAX_TIMER_MS))
    timer.unref()
  }
  arm()
  return { signal: controller.signal, dispose: () => { if (timer) clearTimeout(timer) } }
}
