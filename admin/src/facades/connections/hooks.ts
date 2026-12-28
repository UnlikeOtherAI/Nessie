import type { CommsCapabilityId, CommsConnectionStartRequest, CommsProviderAvailability } from '@nessie/schemas'
import type {
  CommsConnectionDetail,
  CommsConnectionListResponse,
  CommsConnectionStartResponse,
  CommsProvider,
  CommsProvidersResponse,
  CommsResourceToggle,
} from '../../lib/api-client'
import { accountKeys } from '../accounts/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsKeys } from './keys'

export const useCommsConnections = () =>
  useApiQuery<CommsConnectionListResponse>({
    path: '/api/v1/comms/connections',
    queryKey: commsKeys.connections,
  })

export const useCommsProviders = () =>
  useApiQuery<CommsProvidersResponse>({
    path: '/api/v1/comms/providers',
    queryKey: commsKeys.providers,
    staleTime: Infinity,
  })

export const capabilityApproved = (entry: CommsProviderAvailability | undefined, id: string): boolean =>
  entry?.approvedCapabilities?.includes(id) ?? true

export const useCapabilityApproved = (provider: string) => {
  const providers = useCommsProviders()
  const entry = providers.data?.providers.find((item) => item.provider === provider)
  return {
    ready: providers.isSuccess,
    isApproved: (id: string): boolean => providers.isSuccess && capabilityApproved(entry, id),
  }
}

export const useSlackPostingEnabled = (): boolean => useCommsProviders().data?.slackPosting === true

export const useCommsConnection = (id: string | null) =>
  useApiQuery<CommsConnectionDetail>({
    enabled: id !== null,
    keepPrevious: true,
    path: `/api/v1/comms/connections/${id}`,
    queryKey: commsKeys.connection(id ?? 'none'),
  })

export type StartCommsConnectionInput = {
  mailboxTransferId?: string
  provider: CommsProvider
  nativeReturn?: CommsConnectionStartRequest['nativeReturn']
  returnTo?: string
  loginHint?: string
  capabilities?: CommsCapabilityId[]
  connectionId?: string
}

export const useStartCommsConnection = () =>
  useApiMutation({
    mutationFn: (api, input: StartCommsConnectionInput | CommsProvider) => {
      const normalized: StartCommsConnectionInput = typeof input === 'string' ? { provider: input } : input
      const body: Record<string, unknown> = {}
      if (normalized.mailboxTransferId) body.mailboxTransferId = normalized.mailboxTransferId
      if (normalized.capabilities) body.capabilities = normalized.capabilities
      if (normalized.connectionId) body.connectionId = normalized.connectionId
      if (normalized.loginHint) body.loginHint = normalized.loginHint
      if (normalized.returnTo) body.returnTo = normalized.returnTo
      if (normalized.nativeReturn) body.nativeReturn = normalized.nativeReturn
      return api.post<CommsConnectionStartResponse>(`/api/v1/comms/connections/${normalized.provider}/start`, body)
    },
  })

const connectionAndAccountKeys = (id: string) =>
  [commsKeys.connection(id), commsKeys.connections, accountKeys.all] as const

export const useUpdateCommsCapabilities = () =>
  useApiMutation({
    mutationFn: (api, input: { id: string; disabledCapabilities: CommsCapabilityId[] }) =>
      api.patch<CommsConnectionDetail>(`/api/v1/comms/connections/${input.id}/capabilities`, {
        disabledCapabilities: input.disabledCapabilities,
      }),
    invalidate: (_d, input) => connectionAndAccountKeys(input.id),
  })

export const useUpdateCommsResources = () =>
  useApiMutation({
    mutationFn: (api, input: { id: string; resources: CommsResourceToggle[] }) =>
      api.patch<CommsConnectionDetail>(`/api/v1/comms/connections/${input.id}/resources`, {
        resources: input.resources,
      }),
    invalidate: (_d, input) => connectionAndAccountKeys(input.id),
  })

export const useResyncCommsConnection = () =>
  useApiMutation({
    mutationFn: (api, id: string) => api.post<{ queued: boolean }>(`/api/v1/comms/connections/${id}/resync`),
    invalidate: (_d, id) => [commsKeys.connection(id)],
  })

export const useDisconnectCommsConnection = () =>
  useApiMutation({
    invalidate: [commsKeys.connections, accountKeys.all],
    mutationFn: (api, id: string) => api.delete<void>(`/api/v1/comms/connections/${id}`),
  })

export const useDeleteCommsData = () =>
  useApiMutation({
    mutationFn: (api, id: string) => api.delete<void>(`/api/v1/comms/connections/${id}/data`),
    invalidate: (_d, id) => connectionAndAccountKeys(id),
  })
