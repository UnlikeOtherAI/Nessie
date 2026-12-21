import { useQueryClient } from '@tanstack/react-query'
import {
  ChannelsInboxMarkReadInputSchema,
  ChannelsInboxUnreadResponseSchema,
  type ChannelsInboxMarkReadInput,
  type ChannelsInboxUnreadResponse,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useEventStream } from '../realtime/event-stream'
import { refreshLiveQueries } from '../realtime/coalesced-refresh'
import { useApiQuery } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import { channelKeys } from './keys'

const INBOX_SSE_EVENTS = new Set([
  'message.created', 'message.updated', 'message.deleted', 'message.reply.created',
  'thread.created', 'thread.updated', 'thread.read', 'channel.read', 'channel.created',
  'channel.updated', 'channel.member.added', 'channel.member.removed', 'unread.updated',
])

export type ChannelsInboxThreadItem = {
  channelId: string
  channelName: string | null
  channelType: string
  lastActivityAt: string
  projectId: string | null
  replyCount: number
  rootMessageId: string
  rootSenderName: string | null
  snippet: string
  threadId: string
  threadTitle: string | null
  unreadReplyCount: number
}

export type ChannelsInboxThreadsPage = {
  hasMore: boolean
  items: ChannelsInboxThreadItem[]
  nextCursor?: string
  unreadTotal: number
}

export const useChannelsInboxUnread = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const queryClient = useQueryClient()
  useEventStream({
    enabled,
    onFrame: (frame) => {
      if (!frame.event || !INBOX_SSE_EVENTS.has(frame.event)) return
      if (frame.event === 'thread.read' || frame.event === 'channel.read' || frame.event === 'unread.updated') {
        refreshLiveQueries(queryClient, { queryKey: channelKeys.inboxUnread })
        return
      }
      void queryClient.invalidateQueries({ queryKey: channelKeys.inboxUnread })
    },
  })
  return useApiQuery<ChannelsInboxUnreadResponse>({
    enabled,
    path: '/api/v1/messaging/channels/inbox/unread',
    queryKey: channelKeys.inboxUnread,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    schema: ChannelsInboxUnreadResponseSchema,
    staleTime: 10_000,
  })
}

export const useChannelsInboxThreads = ({
  cursor,
  enabled = true,
  unread = true,
}: {
  cursor?: string
  enabled?: boolean
  unread?: boolean
} = {}) =>
  useApiQuery<ChannelsInboxThreadsPage>({
    enabled,
    path: withQueryParams('/api/v1/messaging/channels/inbox/threads', { cursor, unread: unread ? 'true' : undefined }),
    queryKey: channelKeys.inboxThreads({ cursor, unread }),
    staleTime: 10_000,
  })

const sumUnread = (rows: readonly { unreadCount: number }[]) => rows.reduce((sum, entry) => sum + entry.unreadCount, 0)

const applyOptimisticMarkRead = (
  current: ChannelsInboxUnreadResponse,
  input: ChannelsInboxMarkReadInput,
): ChannelsInboxUnreadResponse => {
  if (input.scope === 'threads') return { ...current, threadsUnreadTotal: 0 }
  if (input.scope === 'direct') return { ...current, direct: [], directUnreadTotal: 0 }
  if (input.scope === 'shared') return { ...current, shared: [], sharedUnreadTotal: 0 }
  if (input.scope === 'project') {
    const projects = current.projects.filter((project) => project.projectId !== input.projectId)
    return { ...current, projects, projectsUnreadTotal: sumUnread(projects) }
  }
  const filterOut = <T extends { channelId: string; unreadCount: number }>(rows: readonly T[]): T[] =>
    rows.filter((row) => row.channelId !== input.channelId)
  const projects = current.projects
    .map((project) => {
      const channels = filterOut(project.channels)
      return { ...project, channels, unreadCount: sumUnread(channels) }
    })
    .filter((project) => project.unreadCount > 0 && project.channels.length > 0)
  const direct = filterOut(current.direct)
  const shared = filterOut(current.shared)
  return {
    ...current,
    direct,
    directUnreadTotal: sumUnread(direct),
    projects,
    projectsUnreadTotal: sumUnread(projects),
    shared,
    sharedUnreadTotal: sumUnread(shared),
  }
}

export const useMarkChannelsInboxRead = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<
    { ok?: boolean },
    Error,
    ChannelsInboxMarkReadInput,
    { previous?: ChannelsInboxUnreadResponse }
  >({
    mutationFn: (input) =>
      apiClient.post<{ ok?: boolean }>('/api/v1/messaging/channels/inbox/mark-read', ChannelsInboxMarkReadInputSchema.parse(input)),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: channelKeys.inboxUnread })
      const previous = queryClient.getQueryData<ChannelsInboxUnreadResponse>(channelKeys.inboxUnread)
      if (previous) queryClient.setQueryData(channelKeys.inboxUnread, applyOptimisticMarkRead(previous, input))
      return { previous }
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(channelKeys.inboxUnread, context.previous)
    },
    onSettled: () => {
      for (const queryKey of [
        channelKeys.all,
        threadKeys.unreadMessages, threadKeys.activityRoot
      ]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
