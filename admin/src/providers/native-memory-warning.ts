import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { evictUnreferencedBlobs } from '../lib/blob-cache'

/** Keep displayed data (even for disabled observers), pinned navigation
 * queries, current requests and state needed for optimistic rollbacks. */
export const releaseIdleQueries = (client: QueryClient): void => {
  if (client.isMutating()) return
  client.removeQueries({
    fetchStatus: 'idle',
    predicate: (query) => query.getObserversCount() === 0 && query.gcTime !== Infinity,
  })
}

export const useMemoryWarning = (client: QueryClient) => {
  useEffect(() => {
    const release = () => {
      evictUnreferencedBlobs()
      releaseIdleQueries(client)
    }
    window.addEventListener('nessie:memory-warning', release)
    return () => window.removeEventListener('nessie:memory-warning', release)
  }, [client])
}
