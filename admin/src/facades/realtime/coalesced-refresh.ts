import type { QueryClient, QueryKey } from '@tanstack/react-query'

/**
 * One refresh per burst of live events.
 *
 * A live event that only says "this list changed" used to invalidate its query
 * each time it arrived. React Query cancels the read in flight and starts
 * another on every invalidation, and a cancelled read still reaches the
 * server, so a burst of 25 events became 25 identical requests. This runs the
 * refresh once, and if more events arrive while it is in flight, once more
 * after it settles: the last answer always started after the last event, and a
 * burst of any size costs at most two reads.
 */
export const createCoalescedRefresh = (refresh: () => Promise<unknown>): (() => void) => {
  let running = false
  let again = false
  const run = (): void => {
    running = true
    void refresh().catch(() => undefined).finally(() => {
      running = false
      if (!again) return
      again = false
      run()
    })
  }
  return () => {
    if (running) { again = true; return }
    run()
  }
}

/**
 * Coalesce bursts of realtime invalidation events for a set of query families
 * into one debounced invalidation pass, with deterministic cleanup on unmount.
 */
export const createCoalescedDirectoryRefresh = (
  queryClient: QueryClient,
  keys: readonly QueryKey[],
  delayMs = 150,
) => {
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = () => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      for (const queryKey of keys) {
        void queryClient.invalidateQueries({ queryKey })
      }
    }, delayMs)
  }
  const cancel = () => {
    if (timer === null) return
    clearTimeout(timer)
    timer = null
  }
  return { cancel, schedule }
}
