import { useCallback } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import type {
  KnowledgeItemInfo,
  KnowledgeRoot,
  KnowledgeSharedRow,
  KnowledgeVirtualRow,
  PaginationMeta,
  TransferResult,
  TransferStatus,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import type { KnowledgePageRecord } from './hooks'
import { knowledgeKeys } from './keys'
import {
  restoreKnowledgeRoot,
  restoreKnowledgeVirtualPages,
  SavedKnowledgeRootSchema,
  SavedKnowledgeVirtualPagesSchema,
} from './navigation-cache'
import { retryFailedKnowledgeRead, useSavedKnowledgeRead } from './useSavedKnowledgeRead'
import { refreshWrittenKnowledgePage, refreshWrittenKnowledgePages } from './written-directory'

const BASE = '/api/knowledge-base'

export const useKnowledgeRoot = (enabled = true) => {
  const query = useApiQuery<KnowledgeRoot>({
    enabled,
    keepPrevious: true,
    path: `${BASE}/root`,
    queryKey: knowledgeKeys.root,
    refetchInterval: retryFailedKnowledgeRead,
    staleTime: 30_000,
  })
  return useSavedKnowledgeRead(
    query,
    knowledgeKeys.root,
    knowledgeKeys.rootNavigation,
    SavedKnowledgeRootSchema,
    restoreKnowledgeRoot,
  )
}

type VirtualPage<TRow> = { data: TRow[]; meta?: PaginationMeta }

const nextCursorOf = <TRow>(page: VirtualPage<TRow>): string | undefined =>
  page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined

export const useLatestPages = (projectId?: string, enabled = true) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery<VirtualPage<KnowledgeVirtualRow>>({
    enabled,
    getNextPageParam: nextCursorOf,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<KnowledgeVirtualRow[]>(
        withQueryParams(`${BASE}/latest`, { cursor: pageParam as string | undefined, projectId }),
      ),
    queryKey: knowledgeKeys.latest(projectId),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(
    query,
    knowledgeKeys.latest(projectId),
    knowledgeKeys.latestNavigation(projectId),
    SavedKnowledgeVirtualPagesSchema,
    restoreKnowledgeVirtualPages,
  )
}

export const useSharedWithMe = (enabled = true) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery<VirtualPage<KnowledgeSharedRow>>({
    enabled,
    getNextPageParam: nextCursorOf,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<KnowledgeSharedRow[]>(
        withQueryParams(`${BASE}/shared-with-me`, { cursor: pageParam as string | undefined }),
      ),
    queryKey: knowledgeKeys.sharedWithMe,
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(
    query,
    knowledgeKeys.sharedWithMe,
    knowledgeKeys.sharedNavigation,
    SavedKnowledgeVirtualPagesSchema,
    restoreKnowledgeVirtualPages,
  )
}

export const virtualRows = <TRow>(pages: { pages: VirtualPage<TRow>[] } | undefined): TRow[] =>
  (pages?.pages ?? []).flatMap((page) => page.data)

export const usePageInfo = (pageId?: string, { fresh = false }: { fresh?: boolean } = {}) =>
  useApiQuery<KnowledgeItemInfo>({
    enabled: Boolean(pageId),
    keepPrevious: true,
    path: `${BASE}/pages/${pageId}/info`,
    queryKey: knowledgeKeys.pageInfo(pageId),
    ...(fresh ? { staleTime: 0 } : {}),
  })

export const useSpaceInfo = (spaceId?: string) =>
  useApiQuery<KnowledgeItemInfo>({
    enabled: Boolean(spaceId),
    keepPrevious: true,
    path: `${BASE}/spaces/${spaceId}/info`,
    queryKey: knowledgeKeys.spaceInfo(spaceId),
  })

export const useReindexPage = () => {
  const apiClient = useApiClient()
  return useApiMutation({
    mutationFn: (api, pageId: string) => api.post<KnowledgePageRecord>(`${BASE}/pages/${pageId}/reindex`, {}),
    onSuccess: (page, _v, { queryClient }) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, page)
        .then(() => queryClient.invalidateQueries({ queryKey: knowledgeKeys.pageInfo(page.id) }))
        .catch(() => undefined)
    },
  })
}

export type RenamePageInput = {
  pageId: string
  spaceId: string
  title: string
  revision?: number
}

export const useRenamePage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ pageId, revision, title }: RenamePageInput) =>
      apiClient.patch<KnowledgePageRecord>(
        `${BASE}/pages/${pageId}`,
        { title },
        revision === undefined ? undefined : { 'If-Match': String(revision) },
      ),
    onMutate: async ({ pageId, spaceId, title }) => {
      const key = knowledgeKeys.pageSummaries(spaceId)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<KnowledgePageRecord[]>(key)
      if (previous) {
        queryClient.setQueryData<KnowledgePageRecord[]>(
          key,
          previous.map((page) => (page.id === pageId ? { ...page, title } : page)),
        )
      }
      return { key, previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(context.key, context.previous)
    },
    onSettled: (_page, _error, input) => {
      void refreshWrittenKnowledgePages(queryClient, apiClient, input.spaceId, [input.pageId])
    },
  })
}

export type MovePagesInput = {
  spaceId: string
  pageIds: string[]
  parentPageId: string | null
  revisions?: Record<string, number | undefined>
}

export class MovePagesFailure extends Error {
  readonly code?: string
  constructor(readonly moved: KnowledgePageRecord[], cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Move failed', { cause })
    this.code = (cause as { code?: string } | null)?.code
  }
}

export const useMovePages = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ pageIds, parentPageId, revisions }: MovePagesInput) => {
      const moved: KnowledgePageRecord[] = []
      for (const pageId of pageIds) {
        const revision = revisions?.[pageId]
        try {
          moved.push(
            await apiClient.post<KnowledgePageRecord>(
              `${BASE}/pages/${pageId}/move`,
              { parentPageId },
              revision === undefined ? undefined : { 'If-Match': String(revision) },
            ),
          )
        } catch (error) {
          throw new MovePagesFailure(moved, error)
        }
      }
      return moved
    },
    onMutate: async ({ pageIds, parentPageId, spaceId }) => {
      const key = knowledgeKeys.pageSummaries(spaceId)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<KnowledgePageRecord[]>(key)
      if (previous) {
        const moving = new Set(pageIds)
        queryClient.setQueryData<KnowledgePageRecord[]>(
          key,
          previous.map((page) => (moving.has(page.id) ? { ...page, parentPageId } : page)),
        )
      }
      return { key, previous }
    },
    onError: (error, _input, context) => {
      if (!context?.previous) return
      const moved = new Map(error instanceof MovePagesFailure ? error.moved.map((page) => [page.id, page]) : [])
      queryClient.setQueryData(context.key, context.previous.map((page) => moved.get(page.id) ?? page))
    },
    onSettled: (_pages, _error, input) => {
      void refreshWrittenKnowledgePages(queryClient, apiClient, input.spaceId, input.pageIds)
    },
  })
}

export type TransferPagesInput = {
  operation: 'move' | 'copy'
  pageIds: string[]
  sourceSpaceId: string
  target: { spaceId: string; parentPageId: string | null; taskId?: string }
}

export const useTransferPages = () => {
  const apiClient = useApiClient()
  return useApiMutation<TransferResult, TransferPagesInput>({
    mutationFn: (api, { operation, pageIds, target }) =>
      api.post<TransferResult>(`${BASE}/transfers`, { acknowledged: true, operation, pageIds, target }),
    onSuccess: (result, input, { queryClient }) => {
      void refreshWrittenKnowledgePages(queryClient, apiClient, input.sourceSpaceId, input.pageIds)
      if (result.status !== 'done') return
      for (const page of result.pages) {
        void refreshWrittenKnowledgePages(queryClient, apiClient, input.target.spaceId, [page.pageId])
      }
    },
  })
}

export const useInvalidateTransferReach = () => {
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  return useCallback((input: TransferPagesInput) => {
    void refreshWrittenKnowledgePages(queryClient, apiClient, input.sourceSpaceId, input.pageIds)
  }, [apiClient, queryClient])
}

export const TRANSFER_POLL_MS = 2_000

export const useTransferStatus = (transferId?: string) =>
  useApiQuery<TransferStatus>({
    enabled: Boolean(transferId),
    keepPrevious: true,
    path: `${BASE}/transfers/${transferId}`,
    queryKey: knowledgeKeys.transfer(transferId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'queued' || status === 'running' ? TRANSFER_POLL_MS : false
    },
  })
