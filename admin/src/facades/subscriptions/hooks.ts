import type { SubscriptionModelCatalog, SubscriptionModelOption } from '@nessie/schemas'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { agentKeys } from '../agents/keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { subscriptionKeys } from './keys'
import { accountKeys } from '../accounts/keys'

/**
 * React-Query facade for personal model subscriptions.
 *
 * Every call is scoped server-side to the session user — the client never
 * passes an owner id, and no response here can carry credential material.
 */

export type ModelSubscriptionProviderOption = {
  authStrategy: 'api_key' | 'oauth_device'
  displayName: string
  key: string
  models: SubscriptionModelOption[]
  termsNote: string
}

export type ModelSubscriptionProvidersResponse = {
  /** False when the deployment has no credential vault configured. */
  available: boolean
  providers: ModelSubscriptionProviderOption[]
}

export type ModelSubscription = Partial<Omit<SubscriptionModelCatalog, 'models'>> & {
  accountLabel: string | null
  createdAt: string
  displayName: string
  healthDetail: string | null
  healthReason: string
  id: string
  lastUsedAt: string | null
  models: SubscriptionModelOption[]
  provider: string
  status: 'active' | 'needs_reauthorization' | 'disconnected' | 'error'
}

export const useModelSubscriptionProviders = () => {
  const apiClient = useApiClient()
  return useQuery<ModelSubscriptionProvidersResponse>({
    queryFn: () => apiClient.get('/api/v1/inference/model-subscriptions/providers'),
    queryKey: subscriptionKeys.providers,
  })
}

export const useModelSubscriptions = () => {
  const apiClient = useApiClient()
  return useQuery<ModelSubscription[]>({
    queryFn: () => apiClient.get('/api/v1/inference/model-subscriptions'),
    queryKey: subscriptionKeys.list,
  })
}

export const useLinkModelSubscription = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { provider: string; apiKey: string; subscriptionId?: string }) =>
      apiClient.post<ModelSubscription>('/api/v1/inference/model-subscriptions', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      // The Agent Designer picker composes its options from these links, so a
      // new link has to invalidate the model list too or the option a person
      // just created stays missing until the next reload.
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

export const useDisconnectModelSubscription = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/v1/inference/model-subscriptions/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

export const useRefreshSubscriptionModels = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.post<SubscriptionModelCatalog>(`/api/v1/inference/model-subscriptions/${id}/models/refresh`, {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.list })
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

export type DeviceStart = {
  stateToken: string
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  expiresAt: string
  intervalMs: number
}

export type DevicePoll =
  | { status: 'pending'; intervalMs: number }
  | { status: 'awaiting_confirmation'; accountId: string; accountLabel?: string }
  | { status: 'denied'; reason: string }
  | { status: 'expired' }

/**
 * Device-code sign-in. The client only ever handles a short code, a link, and
 * the identity that came back — the token exchange happens server-side, so no
 * credential passes through the browser.
 */
export const useStartDeviceLink = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: { provider: string; subscriptionId?: string }) =>
      apiClient.post<DeviceStart>('/api/v1/inference/model-subscriptions/device/start', input),
  })
}

export const usePollDeviceLink = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (stateToken: string) =>
      apiClient.post<DevicePoll>('/api/v1/inference/model-subscriptions/device/poll', { stateToken }),
  })
}

export const useConfirmDeviceLink = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (stateToken: string) =>
      apiClient.post<{ subscriptionId: string }>(
        '/api/v1/inference/model-subscriptions/device/confirm',
        { stateToken },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: subscriptionKeys.list })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
      void queryClient.invalidateQueries({ queryKey: agentKeys.models })
    },
  })
}

export const useCancelDeviceLink = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (stateToken: string) =>
      apiClient.post('/api/v1/inference/model-subscriptions/device/cancel', { stateToken }),
  })
}
