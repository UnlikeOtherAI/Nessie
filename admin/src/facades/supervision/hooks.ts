import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  ChannelSupervision,
  MemberSupervision,
  SupervisedConversationList,
  SupervisedMemoryList,
  UpdateMemberSupervisionBody,
} from '@nessie/schemas'

import type { ThreadMessageRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useMutation } from '../../providers/useContentMutation'
import { flattenThreadMessagePages, type ThreadMessagePage, type ThreadMessagePages } from '../threads/queries'
import { supervisionKeys } from './keys'

/**
 * A supervised member's mark and the supervisors' read, in the team the
 * session is working in (docs/standards/member-supervision.md). The routes
 * decide everything; these hooks only read and write them.
 */

const memberPath = (userId: string): string => `/api/people/${encodeURIComponent(userId)}/supervision`

const useSessionTeamId = (): string => useAuthSession().me?.context.teamId ?? ''

export const useMemberSupervision = (userId: string | null | undefined, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<MemberSupervision>({
    enabled: Boolean(userId && teamId) && enabled,
    queryKey: supervisionKeys.member(teamId, userId ?? ''),
    queryFn: () => api.get(memberPath(userId ?? '')),
  })
}

export const useUpdateMemberSupervision = (userId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  const teamId = useSessionTeamId()
  return useMutation({
    mutationFn: (body: UpdateMemberSupervisionBody) => api.put<MemberSupervision>(memberPath(userId), body),
    onSuccess: (saved: MemberSupervision) => {
      queryClient.setQueryData(supervisionKeys.member(teamId, userId), saved)
      void queryClient.invalidateQueries({ queryKey: supervisionKeys.conversations(teamId, userId) })
      void queryClient.invalidateQueries({ queryKey: supervisionKeys.memories(teamId, userId) })
    },
  })
}

export const useSupervisedConversations = (userId: string, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<SupervisedConversationList>({
    enabled: Boolean(teamId) && enabled,
    queryKey: supervisionKeys.conversations(teamId, userId),
    queryFn: () => api.get(`${memberPath(userId)}/conversations`),
    refetchInterval: 30_000,
  })
}

/** One conversation's messages, newest page first, as the chat feed reads them. */
export const useSupervisedConversationMessages = (userId: string, threadId: string | null) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  const query = useInfiniteQuery<ThreadMessagePage, Error, ThreadMessagePages, readonly unknown[], string | undefined>({
    enabled: Boolean(teamId && threadId),
    queryKey: supervisionKeys.messages(teamId, userId, threadId ?? ''),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const search = pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''
      return api.getPage<ThreadMessageRecord[]>(
        `${memberPath(userId)}/conversations/${encodeURIComponent(threadId ?? '')}/messages${search}`,
      )
    },
    getNextPageParam: (page: ThreadMessagePage) => page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined,
    refetchInterval: 15_000,
  })
  return { ...query, messages: flattenThreadMessagePages(query.data) }
}

export const useSupervisedMemories = (userId: string, enabled = true) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<SupervisedMemoryList>({
    enabled: Boolean(teamId) && enabled,
    queryKey: supervisionKeys.memories(teamId, userId),
    queryFn: () => api.get(`${memberPath(userId)}/memories`),
  })
}

/** Whether the room on screen is one its team's supervisors can read: what draws the notice. */
export const useChannelSupervision = (channelId: string | null | undefined) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<ChannelSupervision>({
    enabled: Boolean(teamId && channelId),
    queryKey: supervisionKeys.channel(teamId, channelId ?? ''),
    queryFn: () => api.get(`/api/channels/${encodeURIComponent(channelId ?? '')}/supervision`),
    staleTime: 60_000,
  })
}
