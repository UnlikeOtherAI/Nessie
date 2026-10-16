import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

const pendingRestarts = new WeakMap<QueryClient, {
  context: ReturnType<typeof readTeamContentContext>; queries: Set<Query>
}>()
type RequiredRead = {
  client: QueryClient
  context: ReturnType<typeof readTeamContentContext>
  preceding: Query['promise']
  presentation: 'retain' | 'withhold'
  release: () => void
}
// A completion/gap reconciliation must survive a targeted reader cancelling
// its HTTP request. Only coordination receipts live here, never copied bodies.
const requiredReads = new WeakMap<Query, RequiredRead>()

/** A retained surface may withhold stale bodies while its full read is owed. */
const requiredReadOf = (client: QueryClient, queryKey: QueryKey): RequiredRead | undefined => {
  const query = client.getQueryCache().find({ queryKey, exact: true })
  const receipt = query && requiredReads.get(query)
  return receipt && receipt.client === client && isCurrentTeamContent(receipt.context) ? receipt : undefined
}
export const isThreadReadReconciliationPending = (client: QueryClient, queryKey: QueryKey): boolean =>
  Boolean(requiredReadOf(client, queryKey))

/** A known gap withholds old bodies; ordinary completion retains valid content. */
export const isThreadReadPresentationWithheld = (client: QueryClient, queryKey: QueryKey): boolean =>
  requiredReadOf(client, queryKey)?.presentation === 'withhold'

const notifyCurrentRead = (client: QueryClient, query: Query): void => {
  if (client.getQueryCache().get(query.queryHash) === query) {
    // Keep QueryCache as the observable owner. Re-publish current freshness
    // after a receipt change without changing data or inventing a cache event.
    query.setState({ isInvalidated: query.state.isInvalidated })
  }
}

const scheduleThreadReads = (client: QueryClient, queries: Query[]): void => {
  if (queries.length === 0) return
  const context = readTeamContentContext()
  let scheduled = pendingRestarts.get(client)
  if (!scheduled || scheduled.context !== context) {
    scheduled = { context, queries: new Set<Query>() }
    pendingRestarts.set(client, scheduled)
    const request = scheduled
    setTimeout(() => {
      if (pendingRestarts.get(client) === request) pendingRestarts.delete(client)
      if (isCurrentTeamContent(context)) {
        void client.invalidateQueries({ predicate: (query) => request.queries.has(query) })
      }
    }, 0)
  }
  for (const query of queries) scheduled.queries.add(query)
}

const requireThreadRead = (client: QueryClient, query: Query, presentation: RequiredRead['presentation']): void => {
  const context = readTeamContentContext()
  if (client.getQueryCache().get(query.queryHash) !== query) return
  const existing = requiredReads.get(query)
  if (existing?.context === context) {
    existing.preceding = query.promise
    if (presentation === 'withhold') existing.presentation = 'withhold'
    query.setState({ isInvalidated: true })
    return
  }
  existing?.release()
  let unsubscribe = () => {}
  const receipt: RequiredRead = { client, context, preceding: query.promise, presentation, release: () => {
    const owned = requiredReads.get(query) === receipt
    if (owned) requiredReads.delete(query)
    unsubscribe()
    context.signal.removeEventListener('abort', receipt.release)
    if (owned) notifyCurrentRead(client, query)
  } }
  requiredReads.set(query, receipt)
  unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.query !== query) return
    if (event.type === 'removed' || !isCurrentTeamContent(context)) { receipt.release(); return }
    if (event.type !== 'updated' || event.action.type !== 'success' && event.action.type !== 'error') return
    if (event.action.type === 'success' && event.action.manual) {
      // setQueryData marks its result fresh. A targeted/manual row update
      // cannot prevent the owed full read when a disabled surface is revealed.
      query.setState({ isInvalidated: true })
      return
    }
    // An initial/no-data read cannot be cancelled just to refresh it. Let it
    // fill the feed, then require one request begun after the reconciliation.
    if (query.promise === receipt.preceding) { scheduleThreadReads(client, [query]); return }
    if (event.action.type === 'success') receipt.release()
    // A fresh failed read stays stale under the existing owner; no timer loop.
  })
  context.signal.addEventListener('abort', receipt.release, { once: true })
  // Notify even an already-invalidated disabled query, before its surface is
  // revealed. The existing query remains stale until the full owner succeeds.
  query.setState({ isInvalidated: true })
}

/** Mark the same full reads an existing owner will start itself; no timer or GET. */
export const requireThreadReads = (
  client: QueryClient, queries: Query[], presentation: RequiredRead['presentation'] = 'retain',
): void => {
  for (const query of queries) requireThreadRead(client, query, presentation)
}

/** Unknown coverage keeps the existing scoped reconciliation, once per burst. */
export const restartThreadReadsAfterBurst = (client: QueryClient, queries: Query[]): void => {
  requireThreadReads(client, queries)
  scheduleThreadReads(client, queries)
}

/** Keep current optimistic data rather than rolling back to a pre-fetch snapshot. */
export const cancelThreadReads = async (queries: Query[]): Promise<void> => {
  await Promise.all(queries.filter((query) => query.state.fetchStatus !== 'idle').map((query) => {
    const cancelled = query.cancel({ revert: false, silent: true })
    query.setState({ fetchStatus: 'idle' })
    const required = requiredReads.get(query)
    if (required && isCurrentTeamContent(required.context)
      && required.client.getQueryCache().get(query.queryHash) === query) {
      scheduleThreadReads(required.client, [query])
    }
    return cancelled
  }))
}
