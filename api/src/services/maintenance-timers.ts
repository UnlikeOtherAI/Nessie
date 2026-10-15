/** A shutdown barrier for maintenance bodies that hold database/pool resources. */
export const createMaintenanceTimers = () => {
  const timers: Array<ReturnType<typeof setInterval>> = []
  const active = new Set<Promise<void>>()
  let stopped = false
  const every = (milliseconds: number, body: () => Promise<void>) => {
    let running = false
    timers.push(setInterval(() => {
      if (stopped || running) return
      running = true
      const task = Promise.resolve().then(body).finally(() => {
        running = false
        active.delete(task)
      })
      active.add(task)
      // Bodies report their own failures; still observe an unexpected reject
      // so shutdown can settle it without an unhandled rejection.
      void task.catch(() => undefined)
    }, milliseconds))
  }
  const stop = async (): Promise<void> => {
    stopped = true
    for (const timer of timers) clearInterval(timer)
    await Promise.allSettled([...active])
  }
  return { every, stop }
}
