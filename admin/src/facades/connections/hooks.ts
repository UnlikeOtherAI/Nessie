import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type {
  CommsConnectionDetail,
  CommsConnectionListResponse,
  CommsConnectionStartResponse,
  CommsProvider,
  CommsProvidersResponse,
  CommsResourceToggle,
} from '../../lib/api-client'
import type { CommsCapabilityId, CommsConnectionStartRequest } from '@nessie/schemas'
import { commsKeys } from './keys'
import { accountKeys } from '../accounts/keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * React-Query facade for the Individual Communications Connector "Connected
 * accounts" surface. Every call is scoped server-side to the session user, so
 * the client never passes an owner id. The response envelope is unwrapped by
 * the shared api-client, so hooks receive plain data.
 */
export const useCommsConnections = () => {
  const apiClient = useApiClient()
  return useQuery<CommsConnectionListResponse>({
    queryKey: commsKeys.connections,
    queryFn: () => apiClient.get('/api/v1/comms/connections'),
  })
}

/**
 * Which providers this deployment can complete a connect for. Read before any
 * surface offers a provider button: an unconfigured provider can only be
 * refused by `/start` after the click, which reads as a fault rather than as
 * the deployment gap it is. Deployment config does not change under a session,
 * so this is cached for the session rather than refetched per dialog.
 */
export const useCommsProviders = () => {
  const apiClient = useApiClient()
  return useQuery<CommsProvidersResponse>({
    queryKey: commsKeys.providers,
    queryFn: () => apiClient.get('/api/v1/comms/providers'),
    staleTime: Infinity,
  })
}

/**
 * Whether a provider permission can be offered on this installation: the
 * operator's approved list where the provider has one (Google), every
 * permission otherwise. Nothing is offered until the providers have loaded.
 */
export const useCapabilityApproved = (provider: string) => {
  const providers = useCommsProviders()
  const approved = providers.data?.providers.find((entry) => entry.provider === provider)?.approvedCapabilities
  return {
    ready: providers.isSuccess,
    isApproved: (id: string): boolean => providers.isSuccess && (!approved || approved.includes(id)),
  }
}

/**
 * Whether this installation lets agents post to Slack as the person: off until
 * the operator has added `chat:write` to the Slack app registration
 * (`NESSIE_SLACK_POSTING_ENABLED`). Unknown while loading reads as off, so no
 * surface offers posting it cannot deliver.
 */
export const useSlackPostingEnabled = (): boolean => useCommsProviders().data?.slackPosting === true

export const useCommsConnection = (id: string | null) => {
  const apiClient = useApiClient()
  return useQuery<CommsConnectionDetail>({
    placeholderData: keepPreviousData,
    queryKey: commsKeys.connection(id ?? 'none'),
    queryFn: () => apiClient.get(`/api/v1/comms/connections/${id}`),
    enabled: id !== null,
  })
}

/**
 * Begin an OAuth connect and return the provider authorize URL. The shared
 * authorization facade launches consent and refreshes native reads on return;
 * callers that manage their own flow retain ownership of its launch and refresh.
 */
export type StartCommsConnectionInput = {
  mailboxTransferId?: string
  provider: CommsProvider
  nativeReturn?: CommsConnectionStartRequest['nativeReturn']
  /**
   * Come back to this address of the team's own app after consent instead of
   * Settings › Accounts (the server refuses any other address).
   */
  returnTo?: string
  /** Pre-fills the provider account chooser after mailbox discovery. */
  loginHint?: string
  /** Capability ids from the provider's own catalog. Omitted → the provider default set. */
  capabilities?: CommsCapabilityId[]
  /**
   * Widen this existing connection instead of creating one. The server asks
   * the provider for the union of its current scopes and the new ones.
   */
  connectionId?: string
}

export const useStartCommsConnection = () => {
  const apiClient = useApiClient()
  return useMutation({
    mutationFn: (input: StartCommsConnectionInput | CommsProvider) => {
      const normalized: StartCommsConnectionInput =
        typeof input === 'string' ? { provider: input } : input
      const body: Record<string, unknown> = {}
      if (normalized.mailboxTransferId) body.mailboxTransferId = normalized.mailboxTransferId
      if (normalized.capabilities) body.capabilities = normalized.capabilities
      if (normalized.connectionId) body.connectionId = normalized.connectionId
      if (normalized.loginHint) body.loginHint = normalized.loginHint
      if (normalized.returnTo) body.returnTo = normalized.returnTo
      if (normalized.nativeReturn) body.nativeReturn = normalized.nativeReturn
      return apiClient.post<CommsConnectionStartResponse>(
        `/api/v1/comms/connections/${normalized.provider}/start`,
        body,
      )
    },
  })
}

/**
 * Switch capabilities off locally. This is not a revocation at the provider —
 * a provider grant can only be revoked whole — so the copy says "blocked" and
 * the server enforces it when a tool asks for a credential.
 */
export const useUpdateCommsCapabilities = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; disabledCapabilities: CommsCapabilityId[] }) =>
      apiClient.patch<CommsConnectionDetail>(
        `/api/v1/comms/connections/${input.id}/capabilities`,
        { disabledCapabilities: input.disabledCapabilities },
      ),
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.connection(input.id) })
      void queryClient.invalidateQueries({ queryKey: commsKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useUpdateCommsResources = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { id: string; resources: CommsResourceToggle[] }) =>
      apiClient.patch<CommsConnectionDetail>(
        `/api/v1/comms/connections/${input.id}/resources`,
        { resources: input.resources },
      ),
    onSuccess: (_data, input) => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.connection(input.id) })
      void queryClient.invalidateQueries({ queryKey: commsKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useResyncCommsConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ queued: boolean }>(`/api/v1/comms/connections/${id}/resync`),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.connection(id) })
    },
  })
}

export const useDisconnectCommsConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<void>(`/api/v1/comms/connections/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}

export const useDeleteCommsData = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<void>(`/api/v1/comms/connections/${id}/data`),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: commsKeys.connection(id) })
      void queryClient.invalidateQueries({ queryKey: commsKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    },
  })
}
