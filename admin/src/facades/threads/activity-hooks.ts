import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { useMemo } from 'react'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { usePagedList } from '../pagination/usePagedList'
import { createCoalescedRefresh, refreshLiveQueries } from '../realtime/coalesced-refresh'
import { useEventStream } from '../realtime/event-stream'
import { threadKeys } from './keys'
import { channelKeys } from '../channels/keys'
import { invalidateThreadReadProjections } from './read-invalidation'

export type ThreadActivity = {
  rootMessageId: string
  threadId: string
  threadTitle: string | null
  threadAgentId: string | null
  channelId: string
  channelLabel: string
  root: { id: string; content: string; createdAt: string; author?: { displayName: string }; agentId?: string }
  latestReply: { id: string; content: string; createdAt: string; author?: { displayName: string }; agentId?: string }
  replyCount: number
  unread: boolean
}

export type ThreadActivityResponse = {
  hasMore: boolean
  items: ThreadActivity[]
  nextCursor?: string
  unreadTotal: number
}

type ThreadActivityCache = InfiniteData<ThreadActivityResponse>

export const useThreadActivityPage = (unreadOnly: boolean) =>
  usePagedList<ThreadActivity, ThreadActivityResponse>({
    backward: 'trail',
    items: (data) => data.items,
    params: { unread: unreadOnly ? 'true' : undefined },
    path: '/api/v1/messaging/threads/activity',
    preferenceKey: 'inbox-threads',
    queryKey: threadKeys.activity(unreadOnly),
    refetchInterval: 15_000,
    scope: String(unreadOnly),
  })

export const markThreadActivityReadInCache = (
  cache: ThreadActivityCache | undefined,
  input: { rootMessageId?: string; threadId: string; unreadOnly?: boolean },
): ThreadActivityCache | undefined => {
  if (!cache?.pages.length || !input.rootMessageId) return cache
  let markedUnreadCount = 0
  const pagesWithReadState = cache.pages.map((page) => {
    let pageChanged = false
    const items = page.items.flatMap((item) => {
      if (item.threadId !== input.threadId || item.rootMessageId !== input.rootMessageId || !item.unread) return [item]
      pageChanged = true
      markedUnreadCount += 1
      return input.unreadOnly ? [] : [{ ...item, unread: false }]
    })
    return pageChanged ? { ...page, items } : page
  })
  if (markedUnreadCount === 0) return cache
  return {
    ...cache,
    pages: pagesWithReadState.map((page) => ({
      ...page,
      unreadTotal: Math.max(0, page.unreadTotal - markedUnreadCount),
    })),
  }
}

const parseThreadReadEvent = (
  frameData: string | undefined,
): { rootMessageId?: string; threadId: string; refreshReadState: boolean } | null => {
  if (!frameData) return null
  try {
    const envelope = JSON.parse(frameData) as unknown
    if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) return null
    const data = 'data' in envelope ? envelope.data : envelope
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
    const { rootMessageId, threadId, refreshReadState } = data as Record<string, unknown>
    return (rootMessageId === undefined || typeof rootMessageId === 'string') && typeof threadId === 'string'
      ? { refreshReadState: refreshReadState === true, rootMessageId, threadId }
      : null
  } catch {
    return null
  }
}

export const useThreadActivity = ({
  enabled = true, unreadOnly = false,
}: { enabled?: boolean; unreadOnly?: boolean } = {}) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery<ThreadActivityResponse>({
    enabled,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextCursor : undefined),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.get(
        withQueryParams('/api/v1/messaging/threads/activity', {
          cursor: typeof pageParam === 'string' ? pageParam : undefined,
          unread: unreadOnly ? 'true' : undefined,
        }),
      ),
    queryKey: threadKeys.activity(unreadOnly),
    refetchInterval: 15_000,
  })
  const firstPage = query.data?.pages[0]
  return {
    ...query,
    data: firstPage
      ? {
          hasMore: query.hasNextPage,
          items: (query.data?.pages ?? []).flatMap((page) => page.items),
          unreadTotal: firstPage.unreadTotal,
        }
      : undefined,
  }
}

const INBOX_SSE_EVENTS = new Set([
  'message.created', 'message.updated', 'message.deleted', 'message.reply.created',
  'thread.created', 'thread.updated', 'channel.read', 'channel.created',
  'channel.updated', 'channel.member.added', 'channel.member.removed', 'unread.updated',
])

const ACTIVITY_EVENTS = new Set(['alert.created', 'message.deleted', 'message.reply', 'message.reply.meta'])
const UNREAD_MESSAGE_EVENTS = new Set(['message.deleted', 'message.new', 'message.reply'])

export const useThreadActivityEvents = (): void => {
  const queryClient = useQueryClient()
  const { token } = useAuthSession()
  const refreshActivity = useMemo(() => createCoalescedRefresh(
    () => queryClient.resetQueries({ queryKey: threadKeys.activityRoot }),
  ), [queryClient])

  useEventStream({
    enabled: Boolean(token),
    onFrame: (frame) => {
      if (!frame.event) return
      if (frame.event === 'thread.read') {
        const read = parseThreadReadEvent(frame.data)
        // One shell subscription serves the menu and the open inbox. A valid
        // read already refreshes the inbox through invalidateThreadReadProjections.
        if (!read) {
          refreshLiveQueries(queryClient, { queryKey: channelKeys.inboxUnread })
          return
        }
        invalidateThreadReadProjections(queryClient, read.threadId, read.rootMessageId)
        refreshLiveQueries(queryClient, {
          predicate: (query) => query.queryKey.length > 3,
          queryKey: threadKeys.activityRoot,
        })
        if (!read.rootMessageId || read.refreshReadState) {
          refreshActivity()
          return
        }
        let needsRefresh = false
        for (const unreadOnly of [false, true]) {
          const key = threadKeys.activity(unreadOnly)
          const cached = queryClient.getQueryData<ThreadActivityCache>(key)
          const next = markThreadActivityReadInCache(cached, { ...read, unreadOnly })
          if (next === cached) needsRefresh ||= cached !== undefined
          else queryClient.setQueryData(key, next)
        }
        if (needsRefresh) refreshLiveQueries(queryClient, { queryKey: threadKeys.activityRoot })
        return
      }
      if (INBOX_SSE_EVENTS.has(frame.event)) {
        const filters = { queryKey: channelKeys.inboxUnread }
        if (frame.event === 'channel.read' || frame.event === 'unread.updated') refreshLiveQueries(queryClient, filters)
        else void queryClient.invalidateQueries(filters)
      }
      if (ACTIVITY_EVENTS.has(frame.event)) refreshActivity()
      if (UNREAD_MESSAGE_EVENTS.has(frame.event)) {
        refreshLiveQueries(queryClient, { queryKey: threadKeys.unreadMessages })
      }
    },
  })
}
