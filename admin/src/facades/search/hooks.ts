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
import i18n from '../../i18n/i18n'
import { readStoredString, writeStoredString } from '../../lib/draft-storage'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { searchKeys } from './keys'

const MIN_QUERY_LENGTH = 2
const MAX_QUERY_LENGTH = 200
const DEBOUNCE_MS = 250
const SEARCH_MODE_STORAGE_KEY = 'nessie.search.mode'

const normalizeSearchText = (value: string): string =>
  value.normalize('NFC').replace(/\s+/g, ' ').trim()

export const GLOBAL_SEARCH_MODES = ['fulltext', 'semantic'] as const
export type GlobalSearchMode = (typeof GLOBAL_SEARCH_MODES)[number]

export const LOCAL_SEARCH_KINDS: readonly SearchKind[] = SEARCH_KINDS.filter(
  (kind) => kind !== 'mail_thread' && kind !== 'crm_record',
)

export const toEntitySearchMode = (mode: GlobalSearchMode): EntitySearchMode =>
  mode === 'semantic' ? 'hybrid' : 'lexical'

export const parseGlobalSearchMode = (value: string | null): GlobalSearchMode | null =>
  value === 'semantic' || value === 'fulltext' ? value : value === 'text' ? 'fulltext' : null

export const readStoredSearchMode = (): GlobalSearchMode =>
  parseGlobalSearchMode(readStoredString(SEARCH_MODE_STORAGE_KEY)) ?? 'fulltext'

export const writeStoredSearchMode = (nextMode: GlobalSearchMode): void => {
  writeStoredString(SEARCH_MODE_STORAGE_KEY, nextMode)
}

export const usePersistedGlobalSearchMode = (): readonly [GlobalSearchMode, (nextMode: GlobalSearchMode) => void] => {
  const [mode, setMode] = useState<GlobalSearchMode>(readStoredSearchMode)
  return [
    mode,
    (nextMode: GlobalSearchMode) => {
      setMode(nextMode)
      writeStoredSearchMode(nextMode)
    },
  ] as const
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
    () => searchKeys.results(trimmed, wireMode, kinds, options.perKind, options.limit),
    [trimmed, wireMode, kinds, options.perKind, options.limit],
  )

  const result = useInfiniteQuery({
    enabled: ready,
    placeholderData: undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get(
        withQueryParams('/api/v1/messaging/search', {
          cursor: pageParam || undefined,
          kinds: kinds?.join(','),
          limit: options.limit,
          mode: wireMode,
          perKind: options.perKind,
          query: trimmed,
        }),
        EntitySearchResponseSchema,
      ),
    getNextPageParam: (lastPage) => lastPage.next ?? undefined,
    initialPageParam: '',
    queryKey,
  })

  const pages = result.data?.pages
  const firstPage = pages?.[0]
  const normalizedTrimmed = normalizeSearchText(trimmed)
  const matched = current && ready && !result.isPlaceholderData
    && Boolean(
      firstPage
      && normalizeSearchText(firstPage.query) === normalizedTrimmed
      && firstPage.mode === wireMode,
    )
  const hits = useMemo(
    () => (matched ? pages?.flatMap((page) => page.hits) ?? [] : []),
    [matched, pages],
  )
  const coverage = useMemo(() => (matched ? firstPage?.coverage ?? [] : []), [firstPage, matched])
  const invalidCursor = isInvalidSearchCursor(result.error)
  const failed = ready && result.isError && !invalidCursor

  return {
    appliedQuery: trimmed,
    coverage,
    errorMessage: failed ? i18n.t('searchFailed', { ns: 'search' }) : null,
    hasMore: Boolean(matched && result.hasNextPage),
    hits,
    invalidCursor,
    isFetchingMore: result.isFetchingNextPage,
    isLoading: requested.length >= MIN_QUERY_LENGTH
      && (!current || result.isLoading || (ready && result.isFetching && !matched)),
    loadMore: () => { if (result.hasNextPage && !result.isFetchingNextPage) void result.fetchNextPage() },
    restart: () => { void queryClient.resetQueries({ queryKey }) },
  }
}
