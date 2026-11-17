import type { QueryClient, QueryFilters } from '@tanstack/react-query'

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


/** An already running read predates the event. Let it finish, then read current state. */
export const createCoalescedQueryRefresh = (client: QueryClient, filters: QueryFilters): (() => void) =>
  createCoalescedRefresh(async () => {
    const pending = client.getQueryCache().findAll(filters).flatMap(query => query.promise ? [query.promise] : [])
    await Promise.allSettled(pending)
    await client.invalidateQueries(filters, { cancelRefetch: false })
  })
