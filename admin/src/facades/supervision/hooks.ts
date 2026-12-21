import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { AttachmentRecordSchema, type AttachmentRecord } from '@nessie/schemas'
import type {
  ChannelSupervision,
  MemberSupervision,
  SupervisedConversationList,
  SupervisedMemoryList,
  UpdateMemberSupervisionBody,
} from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { flattenThreadMessagePages, type ThreadMessagePage, type ThreadMessagePages } from '../threads/queries'
import { supervisedFiles } from './files'
import { supervisionKeys } from './keys'

const memberPath = (userId: string): string => `/api/v1/identity/people/${encodeURIComponent(userId)}/supervision`
const useSessionTeamId = (): string => useAuthSession().me?.context.teamId ?? ''

export const useMemberSupervision = (userId: string | null | undefined, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<MemberSupervision>({
    enabled: Boolean(userId && teamId) && enabled,
    path: memberPath(userId ?? ''),
    queryKey: supervisionKeys.member(teamId, userId ?? ''),
  })
}

export const useUpdateMemberSupervision = (userId: string) => {
  const teamId = useSessionTeamId()
  return useApiMutation<MemberSupervision, UpdateMemberSupervisionBody>({
    mutationFn: (api, body) => api.put<MemberSupervision>(memberPath(userId), body),
    onSuccess: (saved, _body, { queryClient }) => {
      queryClient.setQueryData(supervisionKeys.member(teamId, userId), saved)
      void queryClient.invalidateQueries({ queryKey: supervisionKeys.conversations(teamId, userId) })
      void queryClient.invalidateQueries({ queryKey: supervisionKeys.memories(teamId, userId) })
    },
  })
}

export const useSupervisedConversations = (userId: string, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<SupervisedConversationList>({
    enabled: Boolean(teamId) && enabled,
    path: `${memberPath(userId)}/conversations`,
    queryKey: supervisionKeys.conversations(teamId, userId),
    refetchOnMount: 'always', gcTime: 0,
    refetchInterval: 30_000,
  })
}

export const useSupervisedConversationMessages = (userId: string, threadId: string | null) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  const query = useInfiniteQuery<ThreadMessagePage, Error, ThreadMessagePages, readonly unknown[], string | undefined>({
    enabled: Boolean(teamId && threadId),
    queryKey: supervisionKeys.messages(teamId, userId, threadId ?? ''),
    refetchOnMount: 'always', gcTime: 0,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      api.getPage<ThreadMessageRecord[]>(
        withQueryParams(`${memberPath(userId)}/conversations/${encodeURIComponent(threadId ?? '')}/messages`, {
          before: pageParam,
        }),
      ),
    getNextPageParam: (page) => (page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined),
    refetchInterval: 15_000,
  })
  return { ...query, messages: flattenThreadMessagePages(query.data) }
}

export const useSupervisedMemories = (userId: string, enabled = true) => {
  const teamId = useSessionTeamId()
  return useApiQuery<SupervisedMemoryList>({
    enabled: Boolean(teamId) && enabled,
    path: `${memberPath(userId)}/memories`,
    queryKey: supervisionKeys.memories(teamId, userId),
    refetchOnMount: 'always', gcTime: 0, refetchInterval: 30_000,
  })
}

export const useSupervisedFiles = (userId: string, threadId: string, messages: readonly string[]) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  const source = supervisedFiles(userId, threadId)
  return useQueries({ queries: messages.map(id => ({
    queryKey: supervisionKeys.files(teamId, userId, threadId, id),
    enabled: Boolean(teamId && threadId && userId),
    gcTime: 0, refetchOnMount: 'always' as const,
    queryFn: () => api.get<AttachmentRecord[]>(source.listPath(id), AttachmentRecordSchema.array()),
  })) })
}

const channelSupervisionQuery = (api: ReturnType<typeof useApiClient>, teamId: string, channelId: string) => ({
  enabled: Boolean(teamId && channelId),
  queryKey: supervisionKeys.channel(teamId, channelId),
  queryFn: () => api.get<ChannelSupervision>(`/api/v1/identity/channels/${encodeURIComponent(channelId)}/supervision`),
  staleTime: 60_000,
})

export const useChannelSupervision = (channelId: string | null | undefined) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  return useQuery<ChannelSupervision>(channelSupervisionQuery(api, teamId, channelId ?? ''))
}

export const useGuidanceForYouIn = (channelIds: readonly string[]) => {
  const api = useApiClient()
  const teamId = useSessionTeamId()
  const answers = useQueries({
    queries: channelIds.map((channelId) => channelSupervisionQuery(api, teamId, channelId)),
  })
  return {
    guidance: answers.some((answer) => answer.data?.guidanceForYou === true),
    isError: answers.some((answer) => answer.isError),
    isPending: answers.some((answer) => answer.isPending),
  }
}
