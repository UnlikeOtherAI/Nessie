/**
 * Thread reads as plain functions, apart from the hooks that call them.
 *
 * `hooks.ts` owns the SSE stream and reads `import.meta.env` at module scope,
 * so anything importing it drags that in. `navigation/prewarm.ts` needs only
 * the fetcher — and it must be the *same* fetcher the hook uses, or the prewarm
 * would fill the cache under the right key with a shape that drifts.
 */

import {
  infiniteQueryOptions,
  type InfiniteData,
} from '@tanstack/react-query'
import type { ApiResponse } from '@nessie/schemas'
import type { ApiClient, ThreadMessageRecord } from '../../lib/api-client'
import { threadKeys } from './keys'

export type ThreadMessagePage = ApiResponse<ThreadMessageRecord[]>
export type ThreadMessagePages = InfiniteData<ThreadMessagePage, string | undefined>
type ThreadMessageQueryKey =
  | ReturnType<typeof threadKeys.messages>
  | ReturnType<typeof threadKeys.repliesOf>

const messageHistoryPath = (
  threadId: string,
  before?: string,
  rootMessageId?: string,
): string => {
  const search = new URLSearchParams()
  if (before) search.set('before', before)
  if (rootMessageId) search.set('rootMessageId', rootMessageId)
  const suffix = search.size > 0 ? `?${search.toString()}` : ''
  return `/api/v1/messaging/threads/${encodeURIComponent(threadId)}/messages${suffix}`
}

/** One message-history page, retaining the cursor envelope for older reads. */
export const fetchThreadMessages = (
  apiClient: ApiClient,
  threadId: string,
  before?: string,
  rootMessageId?: string,
): Promise<ThreadMessagePage> =>
  apiClient.getPage<ThreadMessageRecord[]>(
    messageHistoryPath(threadId, before, rootMessageId),
  )

/**
 * The exact infinite-query contract shared by the screen and navigation
 * prewarm. Pages arrive newest first from the API; consumers flatten them into
 * chronological order with `flattenThreadMessagePages` below.
 */
export const threadMessagesInfiniteQueryOptions = (
  apiClient: ApiClient,
  threadId: string,
  rootMessageId?: string,
  readNewest?: (id: string) => Promise<ThreadMessagePage>,
) => infiniteQueryOptions<
  ThreadMessagePage,
  Error,
  ThreadMessagePages,
  ThreadMessageQueryKey,
  string | undefined
>({
  staleTime: 30_000,
  refetchOnWindowFocus: true,
  getNextPageParam: (lastPage) =>
    lastPage.meta?.hasMore ? lastPage.meta.nextCursor ?? undefined : undefined,
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam }) => !rootMessageId && pageParam === undefined && readNewest
    ? readNewest(threadId)
    : fetchThreadMessages(apiClient, threadId, pageParam, rootMessageId),
  queryKey: rootMessageId
    ? threadKeys.repliesOf(threadId, rootMessageId)
    : threadKeys.messages(threadId),
})

/** One message by id — what it says and the reply root it hangs under. */
export const fetchThreadMessage = (
  apiClient: ApiClient,
  threadId: string,
  messageId: string,
): Promise<{ message: ThreadMessageRecord }> =>
  apiClient.get(`/api/v1/messaging/threads/${threadId}/messages/${messageId}`)

/** Chronological, duplicate-free rows from newest-page-first query data. */
export const flattenThreadMessagePages = (
  pages: ThreadMessagePages | undefined,
): ThreadMessageRecord[] => {
  if (!pages) return []

  const byId = new Map<string, ThreadMessageRecord>()
  for (const page of pages.pages) {
    for (const message of page.data) {
      // Pages are stored newest-window first. If a boundary shifts while stale
      // pages refetch, keep the copy from the more recent window.
      if (!byId.has(message.id)) byId.set(message.id, message)
    }
  }
  return [...byId.values()].sort((left, right) => {
    const byCreatedAt = left.createdAt.localeCompare(right.createdAt)
    return byCreatedAt === 0 ? left.id.localeCompare(right.id) : byCreatedAt
  })
}

/** Put an accepted send or finished stream in the newest page until REST settles. */
export const upsertNewestThreadMessage = (
  pages: ThreadMessagePages | undefined,
  message: ThreadMessageRecord,
): ThreadMessagePages => {
  if (!pages?.pages[0]) {
    return {
      pageParams: [undefined],
      pages: [{
        data: [message],
        meta: { hasMore: false, nextCursor: null, prevCursor: null },
      }],
    }
  }

  const withoutMessage = pages.pages.map((page) => ({
    ...page,
    data: page.data.filter((entry) => entry.id !== message.id),
  }))
  const firstPage = withoutMessage[0]
  if (!firstPage) return pages
  return {
    ...pages,
    pages: [
      {
        ...firstPage,
        data: [...firstPage.data, message],
      },
      ...withoutMessage.slice(1),
    ],
  }
}

export type ThreadReplyMetaPatch = {
  rootMessageId: string
  replyCount: number
  lastReplyAt?: string | null
  replyParticipantIds?: string[]
}

/** Whether a message id is already present in any cached history page. */
export const hasThreadMessage = (
  pages: ThreadMessagePages | undefined,
  messageId: string,
): boolean => Boolean(pages?.pages.some((page) => page.data.some((entry) => entry.id === messageId)))

const updateRootMessageInPages = (
  pages: ThreadMessagePages | undefined,
  rootMessageId: string,
  updater: (root: ThreadMessageRecord) => ThreadMessageRecord,
): ThreadMessagePages | undefined => {
  if (!pages) return pages
  let changed = false
  const nextPages = pages.pages.map((page) => {
    let pageChanged = false
    const nextData = page.data.map((entry) => {
      if (entry.id !== rootMessageId) return entry
      const updated = updater(entry)
      if (updated === entry) return entry
      pageChanged = true
      changed = true
      return updated
    })
    return pageChanged ? { ...page, data: nextData } : page
  })
  return changed ? { ...pages, pages: nextPages } : pages
}

/** Increment a cached parent message's reply summary from an acknowledged reply. */
export const applyReplyToRootMessage = (
  root: ThreadMessageRecord,
  reply: ThreadMessageRecord,
): ThreadMessageRecord => {
  const authorId = reply.agentId ?? reply.userId ?? null
  const existingParticipants = root.replyParticipantIds ?? []
  const replyParticipantIds = authorId && !existingParticipants.includes(authorId)
    ? [...existingParticipants, authorId]
    : existingParticipants
  // If `message.reply.meta` or a fresher snapshot already advanced `lastReplyAt`
  // to or past this reply's timestamp, the count already includes it.
  const alreadyCovered = Boolean(root.lastReplyAt && reply.createdAt <= root.lastReplyAt)
  return {
    ...root,
    replyCount: alreadyCovered ? (root.replyCount ?? 0) : (root.replyCount ?? 0) + 1,
    lastReplyAt: alreadyCovered ? root.lastReplyAt : reply.createdAt,
    replyParticipantIds,
  }
}

export const applyReplyToParentMessage = (
  pages: ThreadMessagePages | undefined,
  reply: ThreadMessageRecord,
): ThreadMessagePages | undefined => (
  reply.rootMessageId
    ? updateRootMessageInPages(pages, reply.rootMessageId, (root) => applyReplyToRootMessage(root, reply))
    : pages
)

/** Apply authoritative reply summary metadata (e.g. `message.reply.meta`) to a root message. */
export const patchRootMessageReplyMeta = (
  root: ThreadMessageRecord,
  meta: ThreadReplyMetaPatch,
): ThreadMessageRecord => ({
  ...root,
  replyCount: meta.replyCount,
  ...(meta.lastReplyAt !== undefined ? { lastReplyAt: meta.lastReplyAt } : {}),
  ...(meta.replyParticipantIds !== undefined ? { replyParticipantIds: meta.replyParticipantIds } : {}),
})

export const patchThreadMessageReplyMeta = (
  pages: ThreadMessagePages | undefined,
  meta: ThreadReplyMetaPatch,
): ThreadMessagePages | undefined =>
  updateRootMessageInPages(pages, meta.rootMessageId, (root) => patchRootMessageReplyMeta(root, meta))
