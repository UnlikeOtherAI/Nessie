import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import type { CompositeRefusal } from '@nessie/schemas'

export class CompositeRefusalError extends ApiClientError {}

/** Attach to a cached refusal without React Query re-fetching on an enable/key change. */
export const useCompositeRefusalSubscription = (client: QueryClient, queryKey: QueryKey, enabled: boolean): boolean => {
  const error = client.getQueryState(queryKey)?.error
  const [observed, setObserved] = useState<CompositeRefusalError>()
  useEffect(() => {
    if (!(error instanceof CompositeRefusalError)) {
      if (observed) setObserved(undefined)
    } else if (enabled && observed !== error) setObserved(error)
  }, [enabled, error, observed])
  // A first inactive subscription applies the new options without a fetch;
  // subscribing on the following commit honours retryOnMount:false. Later
  // invalidation and explicit retry retain their ordinary recovery behaviour.
  return !(error instanceof CompositeRefusalError) || observed === error
}

export const seedCompositeRefusal = (client: QueryClient, queryKey: QueryKey,
  refusal: { status: number; code: string; message: string; details?: unknown },
): void => {
  void client.cancelQueries({ queryKey, exact: true }, { revert: false })
  const query = client.getQueryCache().build(client, { queryKey })
  const error = new CompositeRefusalError(refusal.message, refusal.code, refusal.status, refusal.details)
  query.setState({
    error, errorUpdateCount: query.state.errorUpdateCount + 1, fetchFailureCount: 1, fetchFailureReason: error,
    status: 'error', fetchStatus: 'idle', errorUpdatedAt: Date.now(),
  })
}

/** Re-seed a mounted team client after renewal as well as on its first mount. */
export const copyCompositeQuery = (source: QueryClient, target: QueryClient, queryKey: QueryKey): void => {
  if (source === target) return
  const answer = source.getQueryState(queryKey)
  const current = target.getQueryState(queryKey)
  if (!answer || Math.max(answer.dataUpdatedAt, answer.errorUpdatedAt)
    <= Math.max(current?.dataUpdatedAt ?? 0, current?.errorUpdatedAt ?? 0)) return
  const newerData = current && current.dataUpdatedAt > answer.dataUpdatedAt
    ? { data: current.data, dataUpdatedAt: current.dataUpdatedAt } : {}
  void target.cancelQueries({ queryKey, exact: true }, { revert: false })
  target.getQueryCache().build(target, { queryKey }).setState({ ...answer, ...newerData, fetchStatus: 'idle' })
}

export const seedCompositeData = (client: QueryClient, queryKey: QueryKey, data: unknown): void => {
  void client.cancelQueries({ queryKey, exact: true }, { revert: false })
  client.setQueryData(queryKey, data)
}

/** Project one validated composite outcome into its existing facade key. */
export const seedCompositeMember = <Key extends string>(client: QueryClient, queryKey: QueryKey,
  response: Partial<Record<Key, unknown>> & { refusals?: Partial<Record<Key, CompositeRefusal>> }, member: Key,
): void => {
  const failure = response.refusals?.[member]
  if (failure) seedCompositeRefusal(client, queryKey, failure)
  else if (response[member] !== undefined) seedCompositeData(client, queryKey, response[member])
  else throw new Error('Composite member has no outcome')
}

