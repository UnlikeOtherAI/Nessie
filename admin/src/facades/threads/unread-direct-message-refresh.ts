import type { QueryClient } from '@tanstack/react-query'
import { createCoalescedQueryRefresh } from '../realtime/coalesced-refresh'
import { threadKeys } from './keys'

// Events and read acknowledgements share one coalescer, owned by the team client.
const refreshes = new WeakMap<QueryClient, () => void>()

export const unreadDirectMessageRefresh = (client: QueryClient): (() => void) => {
  const existing = refreshes.get(client)
  if (existing) return existing
  const refresh = createCoalescedQueryRefresh(client, { queryKey: threadKeys.unreadDirectMessages })
  refreshes.set(client, refresh)
  return refresh
}
