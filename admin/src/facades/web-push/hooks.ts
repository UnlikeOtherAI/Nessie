import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { webPushKeys } from './keys'
import { updateRegisteredEndpoints, type WebPushConfig } from './cache'

export type { WebPushConfig } from './cache'

export const useWebPushConfig = () =>
  useApiQuery<WebPushConfig>({
    path: '/api/v1/messaging/push/web/config',
    queryKey: webPushKeys.config,
    staleTime: Infinity,
  })

export const useSubscribeWebPush = () =>
  useApiMutation<{ endpoint: string }, PushSubscriptionJSON>({
    mutationFn: (apiClient, subscription) => apiClient.post<{ endpoint: string }>('/api/v1/messaging/push/web/subscribe', subscription),
    onSuccess: (subscription, _vars, { queryClient }) => {
      queryClient.setQueryData<WebPushConfig>(webPushKeys.config, (current) =>
        updateRegisteredEndpoints(current, subscription.endpoint, true),
      )
    },
  })

export const useUnsubscribeWebPush = () =>
  useApiMutation<void, { endpoint: string }>({
    mutationFn: (apiClient, body) => apiClient.post<void>('/api/v1/messaging/push/web/unsubscribe', body),
    onSuccess: (_result, input, { queryClient }) => {
      queryClient.setQueryData<WebPushConfig>(webPushKeys.config, (current) =>
        updateRegisteredEndpoints(current, input.endpoint, false),
      )
    },
  })
