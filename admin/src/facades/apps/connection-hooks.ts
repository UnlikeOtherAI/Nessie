import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'

import { useApiClient } from '../../providers/ApiClientProvider'
import { APPS_QUERY_KEY } from './hooks'
import { appText } from '../../i18n/apps'

/** Remove one connection and refresh every list/detail that can name it. */
export const useDisconnectAppConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.delete(`/api/v1/integrations/app-connections/${encodeURIComponent(connectionId)}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

export function useSetAppAudience() {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; scopeType: 'user' | 'team' | 'channel' | 'project' | 'custom'
      scopeId?: string; customAudience?: import('@nessie/schemas').AppCustomAudience; accountLabel?: string }) =>
      api.put('/api/v1/integrations/app-connections/' + encodeURIComponent(id) + '/audience', body),
    onSuccess: () => client.invalidateQueries({ queryKey: APPS_QUERY_KEY }),
  })
}

export const useSetAppToolset = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, full }: { id: string; full: boolean }) =>
      apiClient.post(`/api/v1/integrations/app-connections/${encodeURIComponent(id)}/toolset`, { full }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY }),
  })
}

/**
 * Start the existing account's sign-in again, or verify a newly saved key
 * (`verify: true`); this never creates another row.
 */
export const useReconnectAppConnection = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: string | { connectionId: string; verify?: boolean }) => {
      const connectionId = typeof input === 'string' ? input : input.connectionId
      const verify = typeof input === 'string' ? false : input.verify === true
      return apiClient.post<unknown>(
        `/api/v1/integrations/app-connections/${encodeURIComponent(connectionId)}/reconnect`,
        verify ? { verify: true } : {},
      )
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

/**
 * A person's own sign-in client for their pending connection: sealed by the
 * server with its connection fields, then the sign-in starts with it. The
 * answer is a connect outcome; the secret is dropped with the request.
 */
export const useSaveOwnAppClient = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    // The secret never stays in the mutation cache.
    gcTime: 0,
    mutationFn: (input: {
      connectionId: string
      clientId: string
      clientSecret: string
      connectionFields?: Record<string, string>
    }) => apiClient.post<unknown>(`/api/v1/integrations/app-connections/${encodeURIComponent(input.connectionId)}/client`, {
      clientId: input.clientId,
      clientSecret: input.clientSecret,
      ...(input.connectionFields ? { connectionFields: input.connectionFields } : {}),
    }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

export type AppCapabilitiesRefreshResult = {
  connectionId: string
  status: 'connected' | 'connecting' | 'disabled' | 'error' | 'expired'
  toolCount: number
}

/** Re-probe one account and then read the catalogue's refreshed capability projection. */
export const useRefreshAppConnectionCapabilities = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (connectionId: string) =>
      apiClient.post<AppCapabilitiesRefreshResult>(
        `/api/v1/integrations/app-connections/${encodeURIComponent(connectionId)}/refresh-capabilities`,
        {},
      ),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}

/**
 * The detail hero removes an app by disconnecting every account it currently
 * exposes. Each request keeps the server's per-scope authorization boundary:
 * a client-side list can never remove an account the existing DELETE route
 * would reject.
 */
export const useRemoveAppConnections = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (connectionIds: readonly string[]) => {
      const results = await Promise.allSettled(
        connectionIds.map((connectionId) =>
          apiClient.delete(`/api/v1/integrations/app-connections/${encodeURIComponent(connectionId)}`),
        ),
      )
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error(appText('detail.disconnectError'))
      }
    },
    onSettled: () => {
      // A concurrent change can reject one account after another has already
      // been removed. Wait for every request before re-reading the app, rather
      // than paint stale rows while sibling deletes are still in flight.
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })
}
