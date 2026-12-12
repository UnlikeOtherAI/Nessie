import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
} from '@tanstack/react-query'
import type { ZodType } from 'zod'
import type { ApiClient } from '../../lib/api-client'
import { runInAdmittedTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'

type SchemaOrUndefined<TData> = ZodType<TData> | undefined

/**
 * Placeholder-data guard that keeps previous data across refetches ONLY while
 * the specified query-key segment(s) stay identical (preventing cross-entity flash).
 */
export const keepSameKeySegment = <TData>(...indices: number[]) =>
  (previousData: TData | undefined, previousQuery: { queryKey: QueryKey } | undefined, currentKey?: QueryKey) => {
    if (!previousQuery || !currentKey) return undefined
    return indices.every((index) => previousQuery.queryKey.at(index) === currentKey.at(index))
      ? previousData
      : undefined
  }

export type ApiQueryOptions<TData, TSelected = TData> = Omit<UseQueryOptions<TData, Error, TSelected, QueryKey>, 'queryFn' | 'queryKey'> & {
  /** Keep previous data while refetching across key changes. */
  keepPrevious?: boolean
  /** Relative API path passed to `apiClient.get`. Omit when providing `queryFn`. */
  path?: string
  /** Custom queryFn receiving the active `apiClient`. */
  queryFn?: (apiClient: ApiClient) => Promise<TData>
  queryKey: QueryKey
  /** Optional Zod schema passed to `apiClient.get(path, schema)`. */
  schema?: SchemaOrUndefined<TData>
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
}: ApiQueryOptions<TData, TSelected>) => {
  const apiClient = useApiClient()
  return useQuery<TData, Error, TSelected, QueryKey>({
    ...rest,
    placeholderData: placeholderData ?? (keepPrevious ? keepPreviousData : undefined),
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
    enabled: content.key !== null && Boolean(enabled),
    placeholderData: placeholderData ?? (keepPrevious ? keepPreviousData : undefined),
    queryFn: () => runInAdmittedTeamContent(content, () => {
      if (queryFn) return queryFn(apiClient, content)
      if (!path) throw new Error('useAdmittedQuery requires either `path` or `queryFn`')
      return schema ? apiClient.get(path, schema) : apiClient.get<TData>(path)
    }),
    queryKey: key,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

export type ApiMutationOptions<TData, TVariables> = {
  gcTime?: number
  /** Query keys invalidated automatically on success. */
  invalidate?: readonly QueryKey[] | ((data: TData, variables: TVariables) => readonly QueryKey[])
  /** Query keys invalidated automatically on settle (both success and failure). */
  invalidateOnSettled?:
    | readonly QueryKey[]
    | ((data: TData | undefined, error: Error | null, variables: TVariables) => readonly QueryKey[])
  mutationFn: (apiClient: ApiClient, variables: TVariables) => Promise<TData>
  onError?: (error: Error, variables: TVariables, context: { queryClient: QueryClient }) => unknown
  onSettled?: (
    data: TData | undefined,
    error: Error | null,
    variables: TVariables,
    context: { queryClient: QueryClient },
  ) => unknown
  onSuccess?: (data: TData, variables: TVariables, context: { queryClient: QueryClient }) => unknown
  retry?: boolean | number
  scope?: { id: string }
}

/**
 * Standard content-fenced mutation hook wrapping `providers/useContentMutation`,
 * `useApiClient()`, and declarative query-key invalidation.
 */
export const useApiMutation = <TData = unknown, TVariables = void>({
  gcTime,
  invalidate,
  invalidateOnSettled,
  mutationFn,
  onError,
  onSettled,
  onSuccess,
  retry,
  scope,
}: ApiMutationOptions<TData, TVariables>) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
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
            await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
          }
          if (onSettled) await onSettled(data, error, variables, { queryClient })
        }
      : undefined,
    onSuccess: async (data, variables) => {
      if (invalidate) {
        const keys = typeof invalidate === 'function' ? invalidate(data, variables) : invalidate
        await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
      }
      if (onSuccess) await onSuccess(data, variables, { queryClient })
    },
  })
}
