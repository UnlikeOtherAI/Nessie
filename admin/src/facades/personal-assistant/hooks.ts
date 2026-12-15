import type {
  ChannelRecord,
  PersonalAssistantBootstrapResponse,
  PersonalAssistantStateResponse,
} from '../../lib/api-client'
import { upsertChannel } from '../channels/channel-cache'
import { channelKeys } from '../channels/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { personalAssistantKeys } from './keys'

export {
  isExternalAgentChannel,
  isGlobalAgentChannel,
  isPersonalAssistantChannel,
  isUserDmChannel,
} from './channel-kinds'

export const usePersonalAssistant = (enabled = true) =>
  useApiQuery<PersonalAssistantStateResponse | null>({
    enabled,
    path: '/api/v1/messaging/personal-assistant',
    queryKey: personalAssistantKeys.all,
    retry: false,
    staleTime: 30_000,
  })

export const usePersonalAssistantBootstrap = () =>
  useApiMutation<PersonalAssistantBootstrapResponse>({
    mutationFn: (apiClient) => apiClient.post<PersonalAssistantBootstrapResponse>('/api/v1/messaging/personal-assistant/bootstrap'),
    onSuccess: (response, _vars, { queryClient }) => {
      queryClient.setQueryData<ChannelRecord[] | undefined>(
        channelKeys.all,
        (current) => upsertChannel(current, response.channel),
      )
      queryClient.setQueryData(personalAssistantKeys.all, {
        agent: response.agent,
        channel: response.channel,
        configSummary: response.configSummary,
        instance: response.instance ?? null,
        thread: response.thread,
      } satisfies PersonalAssistantStateResponse)
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: personalAssistantKeys.all })
    },
  })

export const useAddPersonalAssistantPresence = () =>
  useApiMutation<unknown, string>({
    invalidate: [channelKeys.all],
    mutationFn: (apiClient, channelId) => apiClient.post(`/api/v1/messaging/channels/${channelId}/personal-assistant`),
  })

export const useRemovePersonalAssistantPresence = () =>
  useApiMutation<unknown, string>({
    invalidate: [channelKeys.all],
    mutationFn: (apiClient, channelId) => apiClient.delete(`/api/v1/messaging/channels/${channelId}/personal-assistant`),
  })
