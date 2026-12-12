import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  ChannelRecordSchema,
  ChannelDirectoryEntrySchema,
  LockedChannelDoorSchema,
  type ChannelDecisionPolicy,
  type LockedChannelDoor,
  type SetChannelMuteRequest,
  type SetConversationStartBody,
} from '@nessie/schemas'
import type { ChannelRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { userKeys } from '../users/keys'
import { channelKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { upsertChannel } from './channel-cache'
import { cacheDirectoryChannel, refreshDirectoryRecord } from '../navigation-directory/refresh'

export const useChannels = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useApiQuery<ChannelRecord[]>({
    enabled,
    path: '/api/channels',
    queryKey: channelKeys.all,
    refetchOnWindowFocus: true,
    schema: ChannelRecordSchema.array(),
    staleTime: 60_000,
  })

export const useLockedChannelDoors = () =>
  useApiQuery<LockedChannelDoor[]>({
    path: '/api/channels/locked',
    queryKey: channelKeys.locked,
    schema: LockedChannelDoorSchema.array(),
    staleTime: 60_000,
  })

/** Direct doorways may address an integrated channel omitted from the channel directory. */
export const useChannelById = (id: string | undefined) =>
  useApiQuery({
    enabled: Boolean(id),
    queryFn: async (apiClient) => {
      const entry = await apiClient.get(`/api/channels/${id}`, ChannelDirectoryEntrySchema)
      return entry.access === 'full' ? entry.channel : entry
    },
    placeholderData: (previous, query) => (query?.queryKey[2] === id ? previous : undefined),
    queryKey: channelKeys.detail(id),
    refetchInterval: (query) =>
      query.state.data && 'access' in query.state.data
      && query.state.data.accessRequestState === 'pending' ? 5000 : false,
    retry: false,
  })

export const useOpenDm = () =>
  useApiMutation<ChannelRecord, string>({
    invalidate: [channelKeys.all, userKeys.all],
    mutationFn: (api, userId) => api.post(`/api/dm/${userId}`, undefined, undefined, ChannelRecordSchema),
  })

export const useStartChannelConversation = () =>
  useApiMutation<ChannelRecord, { agentIds?: string[]; userIds?: string[] }>({
    invalidate: [agentKeys.all, channelKeys.all, userKeys.all],
    mutationFn: (api, input) => api.post('/api/channels/conversations', {
      agentIds: input.agentIds ?? [],
      userIds: input.userIds ?? [],
    }, undefined, ChannelRecordSchema),
    onSuccess: (channel, _vars, { queryClient }) => {
      queryClient.setQueryData<ChannelRecord[] | undefined>(
        channelKeys.all,
        (current) => upsertChannel(current, channel),
      )
    },
  })

const useChannelDirectoryMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<ChannelRecord>,
) => {
  const apiClient = useApiClient()
  return useApiMutation<ChannelRecord, TInput>({
    mutationFn,
    onSuccess: (channel, _vars, { queryClient }) =>
      refreshDirectoryRecord(queryClient, apiClient, { kind: 'channel', id: channel.id }).catch(() => undefined),
  })
}

export const useCreateChannel = () =>
  useChannelDirectoryMutation<{
    label: string
    projectId?: string
    scope?: 'standalone'
    teamId?: string
    visibility?: ChannelRecord['visibility']
  }>((api, input) => api.post('/api/channels', input, undefined, ChannelRecordSchema))

export const useAddChannelMember = () =>
  useApiMutation<void, { channelId: string; userId: string }>({
    invalidate: [userKeys.all, channelKeys.all],
    mutationFn: (api, input) => api.post<void>(`/api/channels/${input.channelId}/members`, { userId: input.userId }),
  })

export type ChannelMentionAudience = {
  unavailable?: true
  outsiderUserIds: string[]
  viewerCanAddMembers: boolean
}

export const useChannelMentionAudienceCheck = () => {
  const apiClient = useApiClient()
  return useCallback(
    (channelId: string, userIds: string[]) =>
      apiClient.get<ChannelMentionAudience>(
        `/api/channels/${channelId}/mention-audience?userIds=${userIds.map(encodeURIComponent).join(',')}`,
      ),
    [apiClient],
  )
}

export const useRemoveChannelMember = () =>
  useApiMutation<unknown, { channelId: string; userId: string }>({
    invalidate: [userKeys.all, channelKeys.all],
    mutationFn: (api, input) => api.delete(`/api/channels/${input.channelId}/members/${input.userId}`),
  })

export const useUpdateChannel = () =>
  useChannelDirectoryMutation<{
    channelId: string
    label?: string
    topic?: string | null
    description?: string | null
    decisionPolicy?: ChannelDecisionPolicy | null
    visibility?: 'public' | 'protected'
    adminOnlyPosting?: boolean
    mandatoryAnnouncements?: boolean
  }>((api, { channelId, ...body }) => api.patch(`/api/channels/${channelId}`, body, undefined, ChannelRecordSchema))

export const useArchiveChannel = () =>
  useChannelDirectoryMutation<{ channelId: string; archived: boolean }>((api, input) =>
    api.post(`/api/channels/${input.channelId}/${input.archived ? 'archive' : 'unarchive'}`, undefined, undefined, ChannelRecordSchema),
  )

export const useDeleteChannel = () =>
  useApiMutation<void, string>({
    invalidate: [channelKeys.all],
    mutationFn: (api, channelId) => api.delete<void>(`/api/channels/${channelId}`),
  })

export const useJoinChannel = () =>
  useApiMutation<ChannelRecord, { channelId: string }>({
    invalidate: [channelKeys.all],
    mutationFn: (api, input) => api.post(`/api/channels/${input.channelId}/join`, undefined, undefined, ChannelRecordSchema),
    onSuccess: (channel, _vars, { queryClient }) => {
      cacheDirectoryChannel(queryClient, channel.id, channel)
    },
  })

export const useSetChannelMute = () =>
  useApiMutation<{ muted: boolean }, SetChannelMuteRequest & { channelId: string }>({
    invalidate: [channelKeys.all],
    mutationFn: (api, { channelId, muted }) => api.patch(`/api/channels/${channelId}/notifications`, { muted }),
  })

const patchConversationStart = (
  channels: ChannelRecord[] | undefined,
  channelId: string,
  startWithLatestConversation: boolean,
): ChannelRecord[] | undefined => channels?.map((channel) => (
  channel.id === channelId ? { ...channel, startWithLatestConversation } : channel
))

export const useSetConversationStart = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<
    SetConversationStartBody,
    Error,
    SetConversationStartBody & { channelId: string },
    { previous: boolean }
  >({
    mutationFn: ({ channelId, startWithLatestConversation }) =>
      apiClient.patch<SetConversationStartBody>(
        `/api/channels/${encodeURIComponent(channelId)}/conversation-start`,
        { startWithLatestConversation },
      ),
    onMutate: ({ channelId, startWithLatestConversation }) => {
      const cached = queryClient.getQueryData<ChannelRecord[]>(channelKeys.all)
      const previous = cached?.find((channel) => channel.id === channelId)
        ?.startWithLatestConversation ?? false
      queryClient.setQueryData<ChannelRecord[]>(
        channelKeys.all,
        (channels) => patchConversationStart(channels, channelId, startWithLatestConversation),
      )
      return { previous }
    },
    onError: (_error, { channelId }, context) => {
      queryClient.setQueryData<ChannelRecord[]>(
        channelKeys.all,
        (channels) => patchConversationStart(channels, channelId, context?.previous ?? false),
      )
    },
    onSuccess: (result, { channelId }) => {
      queryClient.setQueryData<ChannelRecord[]>(
        channelKeys.all,
        (channels) => patchConversationStart(channels, channelId, result.startWithLatestConversation),
      )
    },
  })
}

export {
  useChannelsInboxThreads,
  useChannelsInboxUnread,
  useMarkChannelsInboxRead,
  type ChannelsInboxThreadItem,
  type ChannelsInboxThreadsPage,
} from './inbox-hooks'
