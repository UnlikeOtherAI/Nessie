import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChannelWebhookRecordSchema,
  ChannelWebhookWithUrlSchema,
  type ChannelWebhookRecord,
  type ChannelWebhookWithUrl,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { channelKeys } from './keys'

/**
 * A channel's incoming webhooks (docs/standards/channel-webhooks.md). The list
 * never carries a URL: only making a webhook or giving it a new address answers
 * one, once, because the server keeps nothing it could show again.
 */

export const useChannelWebhooks = (channelId: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery<ChannelWebhookRecord[]>({
    enabled,
    queryKey: channelKeys.webhooks(channelId),
    queryFn: () => apiClient.get(`/api/v1/messaging/channels/${channelId}/webhooks`, ChannelWebhookRecordSchema.array()),
  })
}

const useInvalidateWebhooks = (channelId: string) => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: channelKeys.webhooks(channelId) })
}

export const useCreateChannelWebhook = (channelId: string) => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateWebhooks(channelId)
  return useMutation<ChannelWebhookWithUrl, Error, { name: string }>({
    mutationFn: ({ name }) => apiClient.post(
      `/api/v1/messaging/channels/${channelId}/webhooks`, { name }, undefined, ChannelWebhookWithUrlSchema,
    ),
    onSuccess: () => void invalidate(),
  })
}

export const useRenameChannelWebhook = (channelId: string) => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateWebhooks(channelId)
  return useMutation<ChannelWebhookRecord, Error, { name: string; webhookId: string }>({
    mutationFn: ({ name, webhookId }) => apiClient.patch(
      `/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}`, { name }, undefined, ChannelWebhookRecordSchema,
    ),
    onSuccess: () => void invalidate(),
  })
}

export const useReplaceChannelWebhookUrl = (channelId: string) => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateWebhooks(channelId)
  return useMutation<ChannelWebhookWithUrl, Error, { webhookId: string }>({
    mutationFn: ({ webhookId }) => apiClient.post(
      `/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}/new-url`, undefined, undefined, ChannelWebhookWithUrlSchema,
    ),
    onSuccess: () => void invalidate(),
  })
}

export const useDeleteChannelWebhook = (channelId: string) => {
  const apiClient = useApiClient()
  const invalidate = useInvalidateWebhooks(channelId)
  return useMutation<void, Error, { webhookId: string }>({
    mutationFn: ({ webhookId }) => apiClient.delete<void>(`/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}`),
    onSuccess: () => void invalidate(),
  })
}
