/** A quiet model stream must still observe original-proof revocation. */
export const startHumanAuthorityMonitor = (
  check: () => Promise<unknown>, intervalMs = 15_000,
): { signal: AbortSignal; dispose: () => void } => {
  const controller = new AbortController()
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const tick = async (): Promise<void> => {
    try { await check() } catch (error) { controller.abort(error); return }
    if (!stopped) schedule()
  }
  const schedule = (): void => {
    timer = setTimeout(() => { if (!stopped) void tick() }, intervalMs)
    timer.unref()
  }
  schedule()
  return { signal: controller.signal, dispose: () => { stopped = true; clearTimeout(timer) } }
}
