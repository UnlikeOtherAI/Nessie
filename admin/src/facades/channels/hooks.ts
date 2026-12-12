import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  ChannelRecordSchema,
  ChannelDirectoryEntrySchema,
  LockedChannelDoorSchema,
  type ChannelDecisionPolicy,
  type SetChannelMuteRequest,
  type SetConversationStartBody,
} from '@nessie/schemas'
import type { ChannelRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { userKeys } from '../users/keys'
import { channelKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { upsertChannel } from './channel-cache'
import { cacheDirectoryChannel, refreshDirectoryRecord } from '../navigation-directory/refresh'

export const useChannels = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const apiClient = useApiClient()

  return useQuery<ChannelRecord[]>({
    enabled,
    queryKey: channelKeys.all,
    queryFn: () => apiClient.get('/api/v1/messaging/channels', ChannelRecordSchema.array()),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })
}

export const useLockedChannelDoors = () => {
  const client = useApiClient()
  return useQuery({ queryKey: channelKeys.locked, staleTime: 60_000,
    queryFn: () => client.get('/api/v1/messaging/channels/locked', LockedChannelDoorSchema.array()) })
}

/** Direct doorways may address an integrated channel omitted from the channel directory. */
export const useChannelById = (id: string | undefined) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: channelKeys.detail(id),
    // Never replay another channel's entitlement or posting authority.
    placeholderData: (previous, query) => query?.queryKey[2] === id ? previous : undefined,
    queryFn: async () => {
      const entry = await apiClient.get(`/api/v1/messaging/channels/${id}`, ChannelDirectoryEntrySchema)
      return entry.access === 'full' ? entry.channel : entry
    },
    refetchInterval: query => query.state.data && 'access' in query.state.data
      && query.state.data.accessRequestState === 'pending' ? 5000 : false,
    retry: false,
  })
}

export const useOpenDm = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (userId: string) =>
      apiClient.post<ChannelRecord>(`/api/v1/messaging/dm/${userId}`, undefined, undefined, ChannelRecordSchema),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: userKeys.all })
    },
  })
}

export const useStartChannelConversation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { agentIds?: string[]; userIds?: string[] }) =>
      apiClient.post<ChannelRecord>('/api/v1/messaging/channels/conversations', {
        agentIds: input.agentIds ?? [],
        userIds: input.userIds ?? [],
      }, undefined, ChannelRecordSchema),
    onSuccess: (channel) => {
      queryClient.setQueryData<ChannelRecord[] | undefined>(
        channelKeys.all,
        (current) => upsertChannel(current, channel),
      )
      void queryClient.invalidateQueries({ queryKey: agentKeys.all })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: userKeys.all })
    },
  })
}

export const useCreateChannel = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      label: string
      projectId?: string
      scope?: 'standalone'
      teamId?: string
      visibility?: ChannelRecord['visibility']
    }) =>
      apiClient.post<ChannelRecord>('/api/v1/messaging/channels', input, undefined, ChannelRecordSchema),
    onSuccess: (channel) => {
      return refreshDirectoryRecord(queryClient, apiClient, { kind: 'channel', id: channel.id }).catch(() => undefined)
    },
  })
}

export const useAddChannelMember = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { channelId: string; userId: string }) =>
      apiClient.post<void>(`/api/v1/messaging/channels/${input.channelId}/members`, {
        userId: input.userId,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: userKeys.all })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

export type ChannelMentionAudience = {
  unavailable?: true
  outsiderUserIds: string[]
  viewerCanAddMembers: boolean
}

/**
 * Asked at send time, never cached: which of the people a draft @mentions
 * have not joined this channel, and whether the author may add them. The answer
 * belongs to the moment of sending — membership can change between two sends.
 */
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

export const useRemoveChannelMember = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { channelId: string; userId: string }) =>
      apiClient.delete(
        `/api/v1/messaging/channels/${input.channelId}/members/${input.userId}`,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: userKeys.all })
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

// sp-channels: channel lifecycle hooks

export const useUpdateChannel = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: {
      channelId: string
      label?: string
      topic?: string | null
      description?: string | null
      decisionPolicy?: ChannelDecisionPolicy | null
      // A standard room's only; the server refuses it on a direct message.
      visibility?: 'public' | 'protected'
      // The announcement gate's (`viewerCanConfigureAnnouncements`), not the
      // room's ordinary management.
      adminOnlyPosting?: boolean
      mandatoryAnnouncements?: boolean
    }) => {
      const { channelId, ...body } = input
      return apiClient.patch<ChannelRecord>(
        `/api/v1/messaging/channels/${channelId}`,
        body,
        undefined,
        ChannelRecordSchema,
      )
    },
    onSuccess: (channel) => {
      return refreshDirectoryRecord(queryClient, apiClient, { kind: 'channel', id: channel.id }).catch(() => undefined)
    },
  })
}

export const useArchiveChannel = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { channelId: string; archived: boolean }) =>
      apiClient.post<ChannelRecord>(
        `/api/v1/messaging/channels/${input.channelId}/${input.archived ? 'archive' : 'unarchive'}`,
        undefined,
        undefined,
        ChannelRecordSchema,
      ),
    onSuccess: (channel) => {
      return refreshDirectoryRecord(queryClient, apiClient, { kind: 'channel', id: channel.id }).catch(() => undefined)
    },
  })
}

/**
 * `DELETE /api/v1/messaging/channels/:channelId` — a soft delete (`deletedAt` with
 * `archivedAt`), gated by `canModifyChannel`. Unlike archiving, nothing in the
 * admin brings a deleted channel back; the old settings dialog's Delete only
 * archived, so this is the first caller of the route.
 */
export const useDeleteChannel = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (channelId: string) => apiClient.delete<void>(`/api/v1/messaging/channels/${channelId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

export const useJoinChannel = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { channelId: string }) =>
      apiClient.post<ChannelRecord>(
        `/api/v1/messaging/channels/${input.channelId}/join`,
        undefined,
        undefined,
        ChannelRecordSchema,
      ),
    onSuccess: (channel) => {
      cacheDirectoryChannel(queryClient, channel.id, channel)
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

export const useSetChannelMute = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation<{ muted: boolean }, Error, SetChannelMuteRequest & { channelId: string }>({
    mutationFn: ({ channelId, muted }) =>
      apiClient.patch<{ muted: boolean }>(`/api/v1/messaging/channels/${channelId}/notifications`, {
        muted,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
    },
  })
}

/** Write one channel's `startWithLatestConversation` into the cached list. */
const patchConversationStart = (
  channels: ChannelRecord[] | undefined,
  channelId: string,
  startWithLatestConversation: boolean,
): ChannelRecord[] | undefined => channels?.map((channel) => (
  channel.id === channelId ? { ...channel, startWithLatestConversation } : channel
))

/**
 * The agent home's "Start with the latest conversation" switch: the reader's
 * own choice for one agent DM, read back by the DM's sidebar entry
 * (`useOpenAgentDm`). Applied to the cached list at once so the switch moves
 * under the finger, and put back if the server refuses it.
 */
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
