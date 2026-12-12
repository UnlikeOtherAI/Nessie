import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { PresenceListResponse, PresenceManualState } from '../../lib/api-client'
import { presenceKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

// Org-wide presence + active-status map. Polled so every avatar can badge other
// users; the current user's own dot is refined locally in PresenceProvider.
export const usePresenceList = (enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<PresenceListResponse>({
    queryKey: presenceKeys.all,
    queryFn: () => apiClient.get('/api/v1/identity/presence'),
    enabled,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
  })
}

export const useSetManualPresence = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (state: PresenceManualState | null) =>
      apiClient.put('/api/v1/identity/presence/me', { state }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: presenceKeys.all })
    },
  })
}
