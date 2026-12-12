import type { PresenceListResponse, PresenceManualState } from '../../lib/api-client'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { presenceKeys } from './keys'

export const usePresenceList = (enabled: boolean) =>
  useApiQuery<PresenceListResponse>({
    enabled,
    path: '/api/v1/identity/presence',
    queryKey: presenceKeys.all,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  })

export const useSetManualPresence = () =>
  useApiMutation<unknown, PresenceManualState | null>({
    invalidate: [presenceKeys.all],
    mutationFn: (apiClient, state) => apiClient.put('/api/v1/identity/presence/me', { state }),
  })
