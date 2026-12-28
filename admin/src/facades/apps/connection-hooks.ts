import { useQueryClient } from '@tanstack/react-query'
import type { AppCustomAudience } from '@nessie/schemas'
import { appText } from '../../i18n/apps'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useApiMutation } from '../shared/api-hooks'
import { APPS_QUERY_KEY } from './hooks'

const connectionPath = (id: string) => `/api/v1/integrations/app-connections/${encodeURIComponent(id)}`
const APPS_INVALIDATE = [APPS_QUERY_KEY] as const

/** Remove one connection and refresh every list/detail that can name it. */
export const useDisconnectAppConnection = () =>
  useApiMutation({
    invalidate: APPS_INVALIDATE,
    mutationFn: (api, connectionId: string) => api.delete(connectionPath(connectionId)),
  })

export function useSetAppAudience() {
  return useApiMutation({
    waitForInvalidation: true,
    invalidate: APPS_INVALIDATE,
    mutationFn: (
      api,
      { id, ...body }: {
        id: string
        scopeType: 'user' | 'team' | 'channel' | 'project' | 'custom'
        scopeId?: string
        customAudience?: AppCustomAudience
        accountLabel?: string
      },
    ) => api.put(`${connectionPath(id)}/audience`, body),
  })
}

export const useSetAppToolset = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: APPS_INVALIDATE,
    mutationFn: (api, { id, full }: { id: string; full: boolean }) =>
      api.post(`${connectionPath(id)}/toolset`, { full }),
  })

/** Start the existing account's sign-in again, or verify a newly saved key (`verify: true`). */
export const useReconnectAppConnection = () =>
  useApiMutation({
    invalidate: APPS_INVALIDATE,
    mutationFn: (api, input: string | { connectionId: string; verify?: boolean }) => {
      const connectionId = typeof input === 'string' ? input : input.connectionId
      const verify = typeof input === 'string' ? false : input.verify === true
      return api.post<unknown>(`${connectionPath(connectionId)}/reconnect`, verify ? { verify: true } : {})
    },
  })

/** Save a person's own OAuth client for a pending connection; `gcTime: 0` drops the secret immediately. */
export const useSaveOwnAppClient = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    gcTime: 0,
    mutationFn: (input: {
      connectionId: string
      clientId: string
      clientSecret: string
      connectionFields?: Record<string, string>
    }) => apiClient.post<unknown>(`${connectionPath(input.connectionId)}/client`, {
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
export const useRefreshAppConnectionCapabilities = () =>
  useApiMutation({
    mutationFn: (api, connectionId: string) =>
      api.post<AppCapabilitiesRefreshResult>(`${connectionPath(connectionId)}/refresh-capabilities`, {}),
    onSettled: (_d, _e, _v, { queryClient }) => {
      void queryClient.invalidateQueries({ queryKey: APPS_QUERY_KEY })
    },
  })

/** Disconnect every account an app currently exposes, preserving per-scope DELETE authorization. */
export const useRemoveAppConnections = () =>
  useApiMutation({
    // Some DELETEs can succeed before a different account refuses removal.
    // Reconcile the list before offering another confirmation.
    invalidateOnSettled: APPS_INVALIDATE,
    waitForInvalidation: true,
    mutationFn: async (api, connectionIds: readonly string[]) => {
      const results = await Promise.allSettled(
        connectionIds.map((connectionId) => api.delete(connectionPath(connectionId))),
      )
      if (results.some((result) => result.status === 'rejected')) {
        throw new Error(appText('detail.disconnectError'))
      }
    },
  })
