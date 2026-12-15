import type { QueryClient, QueryFilters } from '@tanstack/react-query'

/** Keep an older bootstrap/background read from overwriting a precise live row. */
export const settleDirectoryReads = async (cache: QueryClient, filters: QueryFilters[]): Promise<void> => {
  const queries = new Map(filters.flatMap((filter) => cache.getQueryCache().findAll(filter))
    .map((query) => [query.queryHash, query]))
  await Promise.all([...queries.values()].map(async (query) => {
    if (query.state.fetchStatus !== 'fetching') return
    if (query.state.data === undefined) {
      // An initial page establishes its corpus and server pagination metadata.
      // A live update then replaces its row; no additional collection read.
      await query.promise?.catch(() => undefined)
    } else {
      // Keep the displayed corpus and discard the older background answer.
      await cache.cancelQueries({ queryKey: query.queryKey, exact: true })
    }
  }))
}
