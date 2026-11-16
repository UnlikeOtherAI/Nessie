import { useShellQuerySubscription, useShellReadPolicy } from '../realtime/shell-read-policy'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import type { PresenceListResponse, PresenceManualState } from '../../lib/api-client'
import { presenceKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

// Org-wide presence + active-status map. Polled so every avatar can badge other
// users; the current user's own dot is refined locally in PresenceProvider.
export const usePresenceList = (enabled: boolean) => {
  const policy = useShellReadPolicy()
  const apiClient = useApiClient()

  return useQuery<PresenceListResponse>({
    ...useShellQuerySubscription(presenceKeys.all),
    queryKey: presenceKeys.all,
    queryFn: () => apiClient.get('/api/presence'),
    enabled: enabled && policy.attentionEnabled,
    refetchInterval: policy.attentionPolling ? 20_000 : false,
    refetchOnWindowFocus: policy.attentionPolling,
  })
}

export const useSetManualPresence = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (state: PresenceManualState | null) =>
      apiClient.put('/api/presence/me', { state }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: presenceKeys.all })
    },
  })
}
