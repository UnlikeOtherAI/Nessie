import { isCancelledError, type InvalidateQueryFilters, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

const initiatedBy = new WeakMap<Query, { pending: Promise<unknown>; event: string; generation: string }>()
const trailing = new WeakMap<Query, Promise<unknown>>()

/**
 * Socket, stream and read acknowledgements can all refresh the same list.
 * Keep a read already in flight (even the initial page load), then recheck
 * once after it settles. Key by the actual query so overlapping filters share
 * the trailing read without coupling unrelated rooms or replacement caches.
 * Only use for freshness hints. Access changes still supersede older reads.
 */
export const refreshLiveQueries = (
  client: QueryClient, filters: InvalidateQueryFilters, event?: string,
): void => {
  const cache = client.getQueryCache()
  const content = readTeamContentContext()
  const starting: Query[] = []
  for (const query of cache.findAll(filters)) {
    if (query.state.fetchStatus !== 'fetching') {
      if (event && query.isActive()) starting.push(query)
      continue
    }
    const pending = query.promise
    if (!pending || trailing.get(query) === pending) continue
    // A second transport can deliver the very same message. A read started
    // by that message is already new enough. An earlier, unrelated read is not.
    const source = initiatedBy.get(query)
    if (event && source?.pending === pending && source.event === event && source.generation === content.generation) {
      continue
    }
    trailing.set(query, pending)
    const recheck = (error?: unknown) => {
      if (trailing.get(query) !== pending) return
      trailing.delete(query)
      if (isCancelledError(error) || !isCurrentTeamContent(content) || cache.get(query.queryHash) !== query) return
      void client.invalidateQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false })
    }
    void pending.then(() => recheck(), recheck)
  }
  void client.invalidateQueries(filters, { cancelRefetch: false })
  if (event) for (const query of starting) {
    const pending = query.promise
    if (pending && query.state.fetchStatus === 'fetching') {
      initiatedBy.set(query, { pending, event, generation: content.generation })
    }
  }
}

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
