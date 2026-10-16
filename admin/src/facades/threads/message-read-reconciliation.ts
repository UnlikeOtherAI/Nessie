import type { Query, QueryClient } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

const pendingRestarts = new WeakMap<QueryClient, {
  context: ReturnType<typeof readTeamContentContext>; hashes: Set<string>
}>()

/** Unknown coverage keeps the existing scoped reconciliation, once per burst. */
export const restartThreadReadsAfterBurst = (client: QueryClient, queries: Query[]): void => {
  if (queries.length === 0) return
  const context = readTeamContentContext()
  let scheduled = pendingRestarts.get(client)
  if (!scheduled || scheduled.context !== context) {
    scheduled = { context, hashes: new Set<string>() }
    pendingRestarts.set(client, scheduled)
    const request = scheduled
    setTimeout(() => {
      if (pendingRestarts.get(client) === request) pendingRestarts.delete(client)
      if (isCurrentTeamContent(context)) {
        void client.invalidateQueries({ predicate: (query) => request.hashes.has(query.queryHash) })
      }
    }, 0)
  }
  for (const query of queries) scheduled.hashes.add(query.queryHash)
}

/** Keep current optimistic data rather than rolling back to a pre-fetch snapshot. */
export const cancelThreadReads = async (queries: Query[]): Promise<void> => {
  await Promise.all(queries.filter((query) => query.state.fetchStatus === 'fetching').map((query) => {
    const cancelled = query.cancel({ revert: false, silent: true })
    query.setState({ fetchStatus: 'idle' })
    return cancelled
  }))
}
