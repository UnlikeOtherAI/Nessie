import { useCallback } from 'react'
import { keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  KnowledgeItemInfo,
  KnowledgeRoot,
  KnowledgeSharedRow,
  KnowledgeVirtualRow,
  PaginationMeta,
  TransferResult,
  TransferStatus,
} from '@nessie/schemas'
import { knowledgeKeys } from './keys'
import { refreshWrittenKnowledgePage, refreshWrittenKnowledgePages } from './written-directory'
import { useApiClient } from '../../providers/ApiClientProvider'
import type { KnowledgePageRecord } from './hooks'
import { useSavedKnowledgeRead, retryFailedKnowledgeRead } from './useSavedKnowledgeRead'
import { SavedKnowledgeRootSchema, SavedKnowledgeVirtualPagesSchema,
  restoreKnowledgeRoot, restoreKnowledgeVirtualPages } from './navigation-cache'

/**
 * The Documents Finder's reads and writes
 * (docs/plans/2026-09-16-documents-finder-ui/browser-ui.md §11,
 * data-and-api.md §3, §4, §5, §7).
 *
 * They live beside `hooks.ts` rather than inside it because that file is
 * already the whole knowledge surface and this is a new one; they share the
 * one `keys.ts`, which is what actually has to be shared — a second key module
 * would be a second cache identity for the same rows.
 */

const BASE = '/api/knowledge-base'

const search = (params: Record<string, string | undefined>): string => {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(name, value)
  }
  const rendered = query.toString()
  return rendered ? `?${rendered}` : ''
}

// ── The root column ─────────────────────────────────────────────────────────

/**
 * Initial root projection. Committed metadata notifications patch exact root
 * rows while the view stays open; `keepPreviousData` preserves the column when
 * a deliberate fresh route read is needed.
 */
export const useKnowledgeRoot = (enabled = true) => {
  const apiClient = useApiClient()

  const query = useQuery<KnowledgeRoot>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(`${BASE}/root`),
    queryKey: knowledgeKeys.root,
    staleTime: 30_000,
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, knowledgeKeys.root, knowledgeKeys.rootNavigation,
    SavedKnowledgeRootSchema, restoreKnowledgeRoot)
}

// ── The virtual folders ─────────────────────────────────────────────────────

type VirtualPage<TRow> = { data: TRow[]; meta?: PaginationMeta }

const nextCursorOf = <TRow>(page: VirtualPage<TRow>): string | undefined =>
  page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined

/**
 * Latest — every readable document and file, newest modified first, folders
 * excluded. Keyset-paged: a count over every readable space per keystroke is
 * exactly the cost the cap exists to avoid, so there is no total and the
 * status bar says "Showing 50 of more" instead.
 */
export const useLatestPages = (projectId?: string, enabled = true) => {
  const apiClient = useApiClient()

  const query = useInfiniteQuery<VirtualPage<KnowledgeVirtualRow>>({
    enabled,
    getNextPageParam: nextCursorOf,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<KnowledgeVirtualRow[]>(
        `${BASE}/latest${search({ cursor: pageParam as string | undefined, projectId })}`,
      ),
    queryKey: knowledgeKeys.latest(projectId),
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, knowledgeKeys.latest(projectId), knowledgeKeys.latestNavigation(projectId),
    SavedKnowledgeVirtualPagesSchema, restoreKnowledgeVirtualPages)
}

/** Shared with me — pages another person granted the viewer, newest first. */
export const useSharedWithMe = (enabled = true) => {
  const apiClient = useApiClient()

  const query = useInfiniteQuery<VirtualPage<KnowledgeSharedRow>>({
    enabled,
    getNextPageParam: nextCursorOf,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<KnowledgeSharedRow[]>(
        `${BASE}/shared-with-me${search({ cursor: pageParam as string | undefined })}`,
      ),
    queryKey: knowledgeKeys.sharedWithMe,
    refetchInterval: retryFailedKnowledgeRead,
  })
  return useSavedKnowledgeRead(query, knowledgeKeys.sharedWithMe, knowledgeKeys.sharedNavigation,
    SavedKnowledgeVirtualPagesSchema, restoreKnowledgeVirtualPages)
}

/** Flattens the pages an infinite query holds into the rows a column draws. */
export const virtualRows = <TRow>(
  pages: { pages: VirtualPage<TRow>[] } | undefined,
): TRow[] => (pages?.pages ?? []).flatMap((page) => page.data)

// ── Get Info ────────────────────────────────────────────────────────────────

/**
 * Get Info's read. `fresh` reads again however recent the cached answer is —
 * for a decision, such as how many times a delete asks, rather than a glance.
 */
export const usePageInfo = (pageId?: string, { fresh = false }: { fresh?: boolean } = {}) => {
  const apiClient = useApiClient()

  return useQuery<KnowledgeItemInfo>({
    enabled: Boolean(pageId),
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(`${BASE}/pages/${pageId}/info`),
    queryKey: knowledgeKeys.pageInfo(pageId),
    ...(fresh ? { staleTime: 0 } : {}),
  })
}

export const useSpaceInfo = (spaceId?: string) => {
  const apiClient = useApiClient()

  return useQuery<KnowledgeItemInfo>({
    enabled: Boolean(spaceId),
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(`${BASE}/spaces/${spaceId}/info`),
    queryKey: knowledgeKeys.spaceInfo(spaceId),
  })
}

export const useReindexPage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (pageId: string) =>
      apiClient.post<KnowledgePageRecord>(`${BASE}/pages/${pageId}/reindex`, {}),
    onSuccess: (page) => {
      void refreshWrittenKnowledgePage(queryClient, apiClient, page).then(() =>
        queryClient.invalidateQueries({ queryKey: knowledgeKeys.pageInfo(page.id) }),
      ).catch(() => undefined)
    },
  })
}

// ── Rename and in-space move ────────────────────────────────────────────────

export type RenamePageInput = {
  pageId: string
  spaceId: string
  title: string
  /** The row's `revision`, sent as `If-Match` so a stale rename is refused. */
  revision?: number
}

/**
 * Rename in place. Optimistic: the row shows the new name the moment Enter is
 * pressed, and a 409 `KNOWLEDGE_PAGE_REVISION_CONFLICT` puts the old one back.
 * A rename that waited for a round trip would show the old name under a
 * cursor that has already left the field.
 */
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
  /** Source rows, in the order they were selected. */
  pageIds: string[]
  /** The folder they land in; `null` is the space root. */
  parentPageId: string | null
  /** Revisions by page id, for `If-Match`. */
  revisions?: Record<string, number | undefined>
}

export class MovePagesFailure extends Error {
  readonly code?: string
  constructor(readonly moved: KnowledgePageRecord[], cause: unknown) {
    super(cause instanceof Error ? cause.message : 'Move failed', { cause })
    this.code = (cause as { code?: string } | null)?.code
  }
}

/**
 * Moving rows inside one root folder. Sequential rather than parallel: the
 * server assigns `position` on each write, and two concurrent moves into one
 * folder would race for it. The first failure stops the run and is reported —
 * a half-moved selection that reports success is worse than a partial move
 * that says so.
 */
export const useMovePages = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ pageIds, parentPageId, revisions }: MovePagesInput) => {
      const moved: KnowledgePageRecord[] = []
      for (const pageId of pageIds) {
        const revision = revisions?.[pageId]
        try { moved.push(
          await apiClient.post<KnowledgePageRecord>(
            `${BASE}/pages/${pageId}/move`,
            { parentPageId },
            revision === undefined ? undefined : { 'If-Match': String(revision) },
          ),
        ) } catch (error) { throw new MovePagesFailure(moved, error) }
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
      const moved = new Map(error instanceof MovePagesFailure ? error.moved.map(page => [page.id, page]) : [])
      queryClient.setQueryData(context.key, context.previous.map(page => moved.get(page.id) ?? page))
    },
    onSettled: (_pages, _error, input) => {
      void refreshWrittenKnowledgePages(queryClient, apiClient, input.spaceId, input.pageIds)
    },
  })
}

// ── Cross-root transfers (transfer.md §2-§5) ────────────────────────────────

export type TransferPagesInput = {
  operation: 'move' | 'copy'
  /** The selected roots; descendants are the server's business. */
  pageIds: string[]
  /** Where they are leaving, so the cache entry they are leaving is refreshed. */
  sourceSpaceId: string
  target: { spaceId: string; parentPageId: string | null; taskId?: string }
}

/**
 * The one write both doorways make: the drop-point prompt and Move to…'s
 * two-button footer.
 *
 * `acknowledged: true` is set here and nowhere else — it is the client saying
 * it has already shown the audience line and, where it applies, the sentence
 * that sharing ends. The server refuses the body without it so no caller can
 * widen an audience blind, which is why it is not a parameter.
 *
 * **No optimistic write.** An in-space move can put a row back where it was;
 * a transfer cannot, because a refusal may arrive after the server has already
 * counted a 600-page subtree, and because a copy's result is rows that did not
 * exist to put back. The rows move when the server says they moved.
 */
export const useTransferPages = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<TransferResult, Error, TransferPagesInput>({
    mutationFn: ({ operation, pageIds, target }) =>
      apiClient.post<TransferResult>(`${BASE}/transfers`, {
        acknowledged: true,
        operation,
        pageIds,
        target,
      }),
    onSuccess: (result, input) => {
      // Queued roots expose transfer metadata; completed rows also name their exact target IDs.
      void refreshWrittenKnowledgePages(queryClient, apiClient, input.sourceSpaceId, input.pageIds)
      if (result.status !== 'done') return
      for (const page of result.pages) {
        void refreshWrittenKnowledgePages(queryClient, apiClient, input.target.spaceId, [page.pageId])
      }
    },
  })
}

/** Progress reads do not reload either directory; committed worker rows use the same precise presenter. */
export const useInvalidateTransferReach = () => {
  const queryClient = useQueryClient()
  const apiClient = useApiClient()
  return useCallback((input: TransferPagesInput) => {
    void refreshWrittenKnowledgePages(queryClient, apiClient, input.sourceSpaceId, input.pageIds)
  }, [apiClient, queryClient])
}

/** Below this the tray is idle; at or above it the poll is running. */
export const TRANSFER_POLL_MS = 2_000

/**
 * A queued transfer's progress, polled every 2 s while it is `queued` or
 * `running` and never afterwards. `done`/`total` are pages, not bytes, and a
 * failed **move** keeps the batches that committed — the caller must not
 * render them as "nothing happened".
 */
export const useTransferStatus = (transferId?: string) => {
  const apiClient = useApiClient()

  return useQuery<TransferStatus>({
    enabled: Boolean(transferId),
    placeholderData: keepPreviousData,
    queryFn: () => apiClient.get(`${BASE}/transfers/${transferId}`),
    queryKey: knowledgeKeys.transfer(transferId),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'queued' || status === 'running' ? TRANSFER_POLL_MS : false
    },
  })
}
