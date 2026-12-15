import {
  ChannelWebhookRecordSchema,
  ChannelWebhookWithUrlSchema,
  type ChannelWebhookRecord,
  type ChannelWebhookWithUrl,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { channelKeys } from './keys'

export const useChannelWebhooks = (channelId: string, enabled: boolean) =>
  useApiQuery<ChannelWebhookRecord[]>({
    enabled,
    path: `/api/v1/messaging/channels/${channelId}/webhooks`,
    queryKey: channelKeys.webhooks(channelId),
    schema: ChannelWebhookRecordSchema.array(),
  })

export const useCreateChannelWebhook = (channelId: string) =>
  useApiMutation<ChannelWebhookWithUrl, { name: string }>({
    invalidate: [channelKeys.webhooks(channelId)],
    mutationFn: (api, { name }) =>
      api.post(`/api/v1/messaging/channels/${channelId}/webhooks`, { name }, undefined, ChannelWebhookWithUrlSchema),
  })

export const useRenameChannelWebhook = (channelId: string) =>
  useApiMutation<ChannelWebhookRecord, { name: string; webhookId: string }>({
    invalidate: [channelKeys.webhooks(channelId)],
    mutationFn: (api, { name, webhookId }) =>
      api.patch(`/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}`, { name }, undefined, ChannelWebhookRecordSchema),
  })

export const useReplaceChannelWebhookUrl = (channelId: string) =>
  useApiMutation<ChannelWebhookWithUrl, { webhookId: string }>({
    invalidate: [channelKeys.webhooks(channelId)],
    mutationFn: (api, { webhookId }) =>
      api.post(`/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}/new-url`, undefined, undefined, ChannelWebhookWithUrlSchema),
  })

export const useDeleteChannelWebhook = (channelId: string) =>
  useApiMutation<void, { webhookId: string }>({
    invalidate: [channelKeys.webhooks(channelId)],
    mutationFn: (api, { webhookId }) => api.delete<void>(`/api/v1/messaging/channels/${channelId}/webhooks/${webhookId}`),
  })
