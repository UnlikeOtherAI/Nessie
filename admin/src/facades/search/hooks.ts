import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  EntitySearchResponseSchema,
  SEARCH_KINDS,
  type EntitySearchHit,
  type EntitySearchMode,
  type SearchCoverageEntry,
  type SearchKind,
} from '@nessie/schemas'
import { useDebouncedValue } from '../../hooks/useDebouncedValue'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useApiClient } from '../../providers/ApiClientProvider'
import { searchKeys } from './keys'
import i18n from '../../i18n/i18n'

const MIN_QUERY_LENGTH = 2
const MAX_QUERY_LENGTH = 200
const DEBOUNCE_MS = 250
const SEARCH_MODE_STORAGE_KEY = 'nessie.search.mode'

export const GLOBAL_SEARCH_MODES = ['fulltext', 'semantic'] as const
export type GlobalSearchMode = (typeof GLOBAL_SEARCH_MODES)[number]

/**
 * The kinds the top bar asks for on every keystroke: everything local. Remote
 * authorities (a mailbox provider, DeepCRM) run only on the results page.
 */
export const LOCAL_SEARCH_KINDS: readonly SearchKind[] = SEARCH_KINDS.filter(
  (kind) => kind !== 'mail_thread' && kind !== 'crm_record',
)

export const toEntitySearchMode = (mode: GlobalSearchMode): EntitySearchMode =>
  mode === 'semantic' ? 'hybrid' : 'lexical'

export const parseGlobalSearchMode = (value: string | null): GlobalSearchMode | null =>
  value === 'semantic' || value === 'fulltext'
    ? value
    : value === 'text' ? 'fulltext' : null

export const readStoredSearchMode = (): GlobalSearchMode => {
  if (typeof window === 'undefined') return 'fulltext'
  return parseGlobalSearchMode(window.localStorage.getItem(SEARCH_MODE_STORAGE_KEY)) ?? 'fulltext'
}

export const writeStoredSearchMode = (nextMode: GlobalSearchMode): void => {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(SEARCH_MODE_STORAGE_KEY, nextMode)
}

export const usePersistedGlobalSearchMode = (): readonly [GlobalSearchMode, (nextMode: GlobalSearchMode) => void] => {
  const [mode, setMode] = useState<GlobalSearchMode>(readStoredSearchMode)
  const updateMode = (nextMode: GlobalSearchMode) => {
    setMode(nextMode)
    writeStoredSearchMode(nextMode)
  }
  return [mode, updateMode] as const
}

export const isInvalidSearchCursor = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code === 'SEARCH_CURSOR_INVALID'

export type EntitySearchOptions = {
  kinds?: readonly SearchKind[]
  perKind?: number
  limit?: number
  enabled?: boolean
}

export type EntitySearchState = {
  appliedQuery: string
  hits: EntitySearchHit[]
  coverage: SearchCoverageEntry[]
  isLoading: boolean
  isFetchingMore: boolean
  hasMore: boolean
  invalidCursor: boolean
  loadMore: () => void
  restart: () => void
  errorMessage: string | null
}

/**
 * The one search read: one `GET /api/v1/messaging/search` per settled query, with a
 * continuation read only when `loadMore` is pressed on a one-kind query.
 */
export const useEntitySearch = (
  query: string,
  mode: GlobalSearchMode = 'fulltext',
  options: EntitySearchOptions = {},
): EntitySearchState => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const allowed = useOptionalAuthSession()?.me?.context.allowedSections
  const debounced = useDebouncedValue(query, DEBOUNCE_MS)
  const requested = query.trim().slice(0, MAX_QUERY_LENGTH)
  const trimmed = debounced.trim().slice(0, MAX_QUERY_LENGTH)
  const current = requested === trimmed
  const active = (allowed?.includes('search') !== false) && options.enabled !== false
  const ready = active && trimmed.length >= MIN_QUERY_LENGTH
  const wireMode = toEntitySearchMode(mode)
  const kinds = options.kinds
  const queryKey = useMemo(
    () => searchKeys.results(trimmed, wireMode, kinds),
    [trimmed, wireMode, kinds],
  )

  const result = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => apiClient.get(
      `/api/v1/messaging/search?${new URLSearchParams({
        query: trimmed,
        mode: wireMode,
        ...(kinds ? { kinds: kinds.join(',') } : {}),
        ...(options.perKind ? { perKind: String(options.perKind) } : {}),
        ...(options.limit ? { limit: String(options.limit) } : {}),
        ...(pageParam ? { cursor: pageParam } : {}),
      })}`,
      EntitySearchResponseSchema,
    ),
    initialPageParam: '',
    getNextPageParam: (lastPage) => lastPage.next ?? undefined,
    enabled: ready,
  })

  const pages = result.data?.pages
  const hits = useMemo(
    () => (current && ready ? pages?.flatMap((page) => page.hits) ?? [] : []),
    [current, pages, ready],
  )
  const coverage = useMemo(
    () => (current && ready ? pages?.[0]?.coverage ?? [] : []),
    [current, pages, ready],
  )
  const invalidCursor = isInvalidSearchCursor(result.error)
  const failed = ready && result.isError && !invalidCursor

  return {
    appliedQuery: trimmed,
    hits,
    coverage,
    isLoading: requested.length >= MIN_QUERY_LENGTH && (!current || result.isLoading),
    isFetchingMore: result.isFetchingNextPage,
    hasMore: Boolean(result.hasNextPage),
    invalidCursor,
    loadMore: () => { if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage() },
    restart: () => { void queryClient.resetQueries({ queryKey }) },
    errorMessage: failed ? i18n.t('searchFailed', { ns: 'search' }) : null,
  }
}
