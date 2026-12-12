import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { webPushKeys } from './keys'

export type WebPushConfig = {
  enabled: boolean
  publicKey: string | null
  registeredEndpoints: string[]
}

export const useWebPushConfig = () =>
  useApiQuery<WebPushConfig>({
    path: '/api/push/web/config',
    queryKey: webPushKeys.config,
    staleTime: Infinity,
  })

export const useSubscribeWebPush = () =>
  useApiMutation<{ endpoint: string }, PushSubscriptionJSON>({
    mutationFn: (apiClient, subscription) => apiClient.post<{ endpoint: string }>('/api/push/web/subscribe', subscription),
    onSuccess: (subscription, _vars, { queryClient }) => {
      queryClient.setQueryData<WebPushConfig>(
        webPushKeys.config,
        (current) => current && {
          ...current, registeredEndpoints: [...new Set([...current.registeredEndpoints, subscription.endpoint])]
        },
      )
    },
  })

export const useUnsubscribeWebPush = () =>
  useApiMutation<void, { endpoint: string }>({
    mutationFn: (apiClient, body) => apiClient.post<void>('/api/push/web/unsubscribe', body),
    onSuccess: (_result, input, { queryClient }) => {
      queryClient.setQueryData<WebPushConfig>(
        webPushKeys.config,
        (current) => current && {
          ...current, registeredEndpoints: current.registeredEndpoints.filter((endpoint) => endpoint !== input.endpoint)
        },
      )
    },
  })
