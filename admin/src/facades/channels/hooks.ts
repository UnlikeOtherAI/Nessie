import { useCallback } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  ChannelRecordSchema,
  ChannelDirectoryEntrySchema,
  LockedChannelDoorSchema,
  type ChannelDecisionPolicy,
  type ChannelDirectoryEntry,
  type LockedChannelDoor,
  type SetChannelMuteRequest,
  type SetConversationStartBody,
} from '@nessie/schemas'
import type { ChannelRecord, UserRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { userKeys } from '../users/keys'
import { channelKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOptionalAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { addUserChannelMembership, upsertChannel } from './channel-cache'
import { cacheDirectoryChannel, refreshDirectoryRecord } from '../navigation-directory/refresh'

export const useChannels = ({ enabled = true }: { enabled?: boolean } = {}) =>
  useApiQuery<ChannelRecord[]>({
    enabled,
    path: '/api/v1/messaging/channels',
    queryKey: channelKeys.all,
    refetchOnWindowFocus: true,
    schema: ChannelRecordSchema.array(),
    staleTime: 60_000,
  })

/** The list with archived rooms in it, for the Channels menu's Archived channels row. */
export const useArchivedChannels = () =>
  useApiQuery<ChannelRecord[]>({
    path: '/api/v1/messaging/channels?includeArchived=true',
    queryKey: channelKeys.archived,
    schema: ChannelRecordSchema.array(),
    staleTime: 60_000,
  })

export const useLockedChannelDoors = () =>
  useApiQuery<LockedChannelDoor[]>({
    path: '/api/v1/messaging/channels/locked',
    queryKey: channelKeys.locked,
    schema: LockedChannelDoorSchema.array(),
    staleTime: 60_000,
  })

/** Direct doorways may address an integrated channel omitted from the channel directory. */
export const useChannelById = (id: string | undefined) =>
  useApiQuery({
    enabled: Boolean(id),
    queryFn: async (apiClient) => {
      const entry = await apiClient.get(`/api/v1/messaging/channels/${id}`, ChannelDirectoryEntrySchema)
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
    mutationFn: (api, userId) => api.post(`/api/v1/messaging/dm/${userId}`, undefined, undefined, ChannelRecordSchema),
  })

export const useStartChannelConversation = () =>
  useApiMutation<ChannelRecord, { agentIds?: string[]; userIds?: string[] }>({
    invalidate: [agentKeys.all, channelKeys.all, userKeys.all],
    mutationFn: (api, input) => api.post('/api/v1/messaging/channels/conversations', {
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

const recordCurrentUserChannelMembership = (
  queryClient: QueryClient,
  userId: string | undefined,
  channelId: ChannelRecord['id'],
) => {
  queryClient.setQueryData<UserRecord[]>(
    userKeys.all,
    (current) => addUserChannelMembership(current, userId, channelId),
  )
  void queryClient.invalidateQueries({ queryKey: userKeys.all })
}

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

export const useCreateChannel = () => {
  const apiClient = useApiClient()
  const currentUserId = useOptionalAuthSession()?.me?.user.id
  return useApiMutation<ChannelRecord, {
    label: string
    projectId?: string
    scope?: 'standalone'
    teamId?: string
    visibility?: ChannelRecord['visibility']
  }>({
    mutationFn: (api, input) => api.post('/api/v1/messaging/channels', input, undefined, ChannelRecordSchema),
    onSuccess: (channel, _vars, { queryClient }) => {
      recordCurrentUserChannelMembership(queryClient, currentUserId, channel.id)
      return refreshDirectoryRecord(queryClient, apiClient, { kind: 'channel', id: channel.id }).catch(() => undefined)
    },
  })
}

export const useAddChannelMember = () =>
  useApiMutation<void, { channelId: string; userId: string }>({
    invalidate: [userKeys.all, channelKeys.all],
    mutationFn: (api, input) => api.post<void>(`/api/v1/messaging/channels/${input.channelId}/members`, { userId: input.userId }),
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
        `/api/v1/messaging/channels/${channelId}/mention-audience?userIds=${userIds.map(encodeURIComponent).join(',')}`,
      ),
    [apiClient],
  )
}

export const useRemoveChannelMember = () =>
  useApiMutation<unknown, { channelId: string; userId: string }>({
    invalidate: [userKeys.all, channelKeys.all],
    mutationFn: (api, input) => api.delete(`/api/v1/messaging/channels/${input.channelId}/members/${input.userId}`),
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
  }>((api, { channelId, ...body }) => api.patch(`/api/v1/messaging/channels/${channelId}`, body, undefined, ChannelRecordSchema))

export const useArchiveChannel = () =>
  useChannelDirectoryMutation<{ channelId: string; archived: boolean }>((api, input) =>
    api.post(`/api/v1/messaging/channels/${input.channelId}/${input.archived ? 'archive' : 'unarchive'}`, undefined, undefined, ChannelRecordSchema),
  )

export const useDeleteChannel = () =>
  useApiMutation<void, string>({
    invalidate: [channelKeys.all],
    mutationFn: (api, channelId) => api.delete<void>(`/api/v1/messaging/channels/${channelId}`),
  })

export const useJoinChannel = () => {
  const currentUserId = useOptionalAuthSession()?.me?.user.id
  return useApiMutation<ChannelRecord, { channelId: string }>({
    mutationFn: (api, input) => api.post(`/api/v1/messaging/channels/${input.channelId}/join`, undefined, undefined, ChannelRecordSchema),
    onSuccess: async (channel, _vars, { queryClient }) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: channelKeys.all }),
        queryClient.cancelQueries({ queryKey: channelKeys.detail(channel.id) }),
      ])
      queryClient.setQueryData<ChannelRecord[]>(
        channelKeys.all,
        (current) => upsertChannel(current, channel),
      )
      cacheDirectoryChannel(queryClient, channel.id, channel)
      recordCurrentUserChannelMembership(queryClient, currentUserId, channel.id)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: channelKeys.all }),
        queryClient.invalidateQueries({ queryKey: channelKeys.detail(channel.id) }),
        queryClient.invalidateQueries({ queryKey: channelKeys.locked }),
      ])
    },
  })
}

export const useSetChannelMute = () =>
  useApiMutation<{ muted: boolean }, SetChannelMuteRequest & { channelId: string }>({
    mutationFn: (api, { channelId, muted }) =>
      api.patch(`/api/v1/messaging/channels/${channelId}/notifications`, { muted }),
    onSuccess: ({ muted }, { channelId }, { queryClient }) => {
      const patch = (row: ChannelRecord) => row.id === channelId ? { ...row, muted } : row
      for (const key of [channelKeys.all, channelKeys.archived]) {
        queryClient.setQueryData<ChannelRecord[]>(key, (rows) => rows?.map(patch))
      }
      type Limited = Extract<ChannelDirectoryEntry, { access: 'limited' }>
      queryClient.setQueryData<ChannelRecord | Limited | null>(channelKeys.detail(channelId), (row) =>
        row && !('access' in row) ? patch(row) : row)
    },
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
        `/api/v1/agents/channels/${encodeURIComponent(channelId)}/conversation-start`,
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
