import type { QueryClient, QueryKey } from '@tanstack/react-query'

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
