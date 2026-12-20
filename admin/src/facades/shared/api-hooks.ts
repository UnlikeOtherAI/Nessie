import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { ApiResponseDataSchema } from '@nessie/client-core'
import type { ApiClient } from '../../lib/api-client'
import { runInAdmittedTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

export type ApiQueryOptions<TData, TSelected = TData> = Omit<
  UseQueryOptions<NoInfer<TData>, Error, TSelected, QueryKey>, 'queryFn' | 'queryKey'
> & {
  /** Keep previous data while refetching across key changes. */
  keepPrevious?: boolean
  /** Relative API path passed to `apiClient.get`. Omit when providing `queryFn`. */
  path?: string
  /** Custom queryFn receiving the active `apiClient`. */
  queryFn?: (apiClient: ApiClient) => Promise<TData>
  queryKey: QueryKey
  /** Optional Zod schema passed to `apiClient.get(path, schema)`. */
  schema?: ApiResponseDataSchema<TData>
}

/**
 * Standard read hook wrapping `useApiClient()` + `useQuery()`.
 */
export const useApiQuery = <TData, TSelected = TData>({
  keepPrevious = false,
  path,
  placeholderData,
  queryFn,
  queryKey,
  schema,
  ...rest
}: ApiQueryOptions<TData, TSelected>): UseQueryResult<TSelected, Error> => {
  const apiClient = useApiClient()
  return useQuery<TData, Error, TSelected, QueryKey>({
    ...rest,
    placeholderData: placeholderData === undefined && keepPrevious ? keepPreviousData : placeholderData,
    queryFn: () => {
      if (queryFn) return queryFn(apiClient)
      if (!path) throw new Error('useApiQuery requires either `path` or `queryFn`')
      return schema ? apiClient.get(path, schema) : apiClient.get<TData>(path)
    },
    queryKey,
  })
}

export type AdmittedQueryOptions<TData> = Omit<ApiQueryOptions<TData>, 'queryFn' | 'queryKey'> & {
  /** Key builder receiving the current content generation. */
  queryKey: (generation: string) => QueryKey
  /** Custom queryFn receiving `(apiClient, content)` inside `runInAdmittedTeamContent`. */
  queryFn?: (apiClient: ApiClient, content: TeamContentContext) => Promise<TData>
}

/**
 * Team-content-admitted read hook: fences `enabled` and `data` on `content.key !== null`,
 * scopes the query key by `content.generation`, and wraps the fetch in `runInAdmittedTeamContent`.
 */
export const useAdmittedQuery = <TData>({
  enabled = true,
  keepPrevious = false,
  path,
  placeholderData,
  queryFn,
  queryKey,
  schema,
  ...rest
}: AdmittedQueryOptions<TData>) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const key = queryKey(content.generation)
  const query = useQuery<TData, Error, TData, QueryKey>({
    ...rest,
    enabled: content.key === null ? false : enabled,
    placeholderData: placeholderData === undefined && keepPrevious ? keepPreviousData : placeholderData,
    queryFn: () => runInAdmittedTeamContent(content, () => {
      if (queryFn) return queryFn(apiClient, content)
      if (!path) throw new Error('useAdmittedQuery requires either `path` or `queryFn`')
      return schema ? apiClient.get(path, schema) : apiClient.get<TData>(path)
    }),
    queryKey: key,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

export const DEFAULT_INVALIDATION_WAIT_TIMEOUT_MS = 4_000

const settleInvalidations = (
  refreshes: Promise<void>[],
  timeoutMs = DEFAULT_INVALIDATION_WAIT_TIMEOUT_MS,
): Promise<void> => {
  if (refreshes.length === 0) return Promise.resolve()
  const settled = Promise.allSettled(refreshes).then(() => undefined)
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return settled
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs)
  })
  return Promise.race([settled, timedOut]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export type ApiMutationOptions<TData, TVariables> = {
  gcTime?: number
  /** Query keys invalidated automatically on success. */
  invalidate?: readonly QueryKey[] | ((data: NoInfer<TData>, variables: NoInfer<TVariables>) => readonly QueryKey[])
  /** Query keys invalidated automatically on settle (both success and failure). */
  invalidateOnSettled?:
    | readonly QueryKey[]
    | ((data: NoInfer<TData> | undefined, error: Error | null, variables: NoInfer<TVariables>) => readonly QueryKey[])
  /** Upper bound in milliseconds to wait when `waitForInvalidation` is true. */
  invalidationTimeoutMs?: number
  mutationFn: (apiClient: ApiClient, variables: TVariables) => Promise<TData>
  onError?: (error: Error, variables: NoInfer<TVariables>, context: { queryClient: QueryClient }) => unknown
  onSettled?: (
    data: NoInfer<TData> | undefined,
    error: Error | null,
    variables: NoInfer<TVariables>,
    context: { queryClient: QueryClient },
  ) => unknown
  onSuccess?: (data: NoInfer<TData>, variables: NoInfer<TVariables>, context: { queryClient: QueryClient }) => unknown
  retry?: boolean | number
  scope?: { id: string }
  /** Keep the mutation pending until its invalidated queries have refreshed. */
  waitForInvalidation?: boolean
}

/**
 * Standard content-fenced mutation hook wrapping `providers/useContentMutation`,
 * `useApiClient()`, and declarative query-key invalidation.
 */
export const useApiMutation = <TData = unknown, TVariables = void>({
  gcTime,
  invalidate,
  invalidateOnSettled,
  invalidationTimeoutMs,
  mutationFn,
  onError,
  onSettled,
  onSuccess,
  retry,
  scope,
  waitForInvalidation = false,
}: ApiMutationOptions<TData, TVariables>) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const refreshQueries = (keys: readonly QueryKey[]) => {
    const refreshes = keys.map((queryKey) => queryClient.invalidateQueries({ queryKey }))
    return waitForInvalidation ? settleInvalidations(refreshes, invalidationTimeoutMs) : undefined
  }
  return useMutation<TData, Error, TVariables>({
    ...(gcTime !== undefined ? { gcTime } : {}),
    ...(retry !== undefined ? { retry } : {}),
    ...(scope ? { scope } : {}),
    mutationFn: (variables) => mutationFn(apiClient, variables),
    onError: onError ? (error, variables) => onError(error, variables, { queryClient }) : undefined,
    onSettled: invalidateOnSettled || onSettled
      ? async (data, error, variables) => {
          if (invalidateOnSettled) {
            const keys = typeof invalidateOnSettled === 'function'
              ? invalidateOnSettled(data, error, variables)
              : invalidateOnSettled
            const refresh = refreshQueries(keys)
            if (refresh) await refresh
          }
          if (onSettled) await onSettled(data, error, variables, { queryClient })
        }
      : undefined,
    onSuccess: async (data, variables) => {
      if (invalidate) {
        const keys = typeof invalidate === 'function' ? invalidate(data, variables) : invalidate
        const refresh = refreshQueries(keys)
        if (refresh) await refresh
      }
      if (onSuccess) await onSuccess(data, variables, { queryClient })
    },
  })
}
