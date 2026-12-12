import type { SubscriptionModelCatalog, SubscriptionModelOption } from '@nessie/schemas'
import { agentKeys } from '../agents/keys'
import { accountKeys } from '../accounts/keys'
import { subscriptionKeys } from './keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'

export type ModelSubscriptionProviderOption = {
  authStrategy: 'api_key' | 'oauth_device'
  displayName: string
  key: string
  models: SubscriptionModelOption[]
  termsNote: string
}

export type ModelSubscriptionProvidersResponse = {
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

const SUBSCRIPTION_INVALIDATIONS = [subscriptionKeys.list, accountKeys.all, agentKeys.models] as const

export const useModelSubscriptionProviders = () =>
  useApiQuery<ModelSubscriptionProvidersResponse>({
    path: '/api/v1/inference/model-subscriptions/providers',
    queryKey: subscriptionKeys.providers,
  })

export const useModelSubscriptions = () =>
  useApiQuery<ModelSubscription[]>({
    path: '/api/v1/inference/model-subscriptions',
    queryKey: subscriptionKeys.list,
  })

export const useLinkModelSubscription = () =>
  useApiMutation<ModelSubscription, { provider: string; apiKey: string; subscriptionId?: string }>({
    invalidate: SUBSCRIPTION_INVALIDATIONS,
    mutationFn: (api, input) => api.post('/api/v1/inference/model-subscriptions', input),
  })

export const useDisconnectModelSubscription = () =>
  useApiMutation<unknown, string>({
    invalidate: SUBSCRIPTION_INVALIDATIONS,
    mutationFn: (api, id) => api.delete(`/api/v1/inference/model-subscriptions/${id}`),
  })

export const useRefreshSubscriptionModels = () =>
  useApiMutation<SubscriptionModelCatalog, string>({
    invalidate: [subscriptionKeys.list, agentKeys.models],
    mutationFn: (api, id) => api.post(`/api/v1/inference/model-subscriptions/${id}/models/refresh`, {}),
  })

export const useStartDeviceLink = () =>
  useApiMutation<DeviceStart, { provider: string; subscriptionId?: string }>({
    mutationFn: (api, input) => api.post('/api/v1/inference/model-subscriptions/device/start', input),
  })

export const usePollDeviceLink = () =>
  useApiMutation<DevicePoll, string>({
    mutationFn: (api, stateToken) => api.post('/api/v1/inference/model-subscriptions/device/poll', { stateToken }),
  })

export const useConfirmDeviceLink = () =>
  useApiMutation<{ subscriptionId: string }, string>({
    invalidate: SUBSCRIPTION_INVALIDATIONS,
    mutationFn: (api, stateToken) => api.post('/api/v1/inference/model-subscriptions/device/confirm', { stateToken }),
  })

export const useCancelDeviceLink = () =>
  useApiMutation<unknown, string>({
    mutationFn: (api, stateToken) => api.post('/api/v1/inference/model-subscriptions/device/cancel', { stateToken }),
  })
