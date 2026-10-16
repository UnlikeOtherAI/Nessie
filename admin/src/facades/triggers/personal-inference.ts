import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PersonalAutomationAuthorizationStatusSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { triggerKeys } from './keys'

export const usePersonalAutomationAuthorization = (triggerId: string, enabled: boolean) => {
  const api = useApiClient()
  const layerEnabled = useLayerRead(triggerKeys.personalAuthorization(triggerId), enabled)
  return useQuery({ queryKey: triggerKeys.personalAuthorization(triggerId), enabled: layerEnabled,
    queryFn: async () => PersonalAutomationAuthorizationStatusSchema.parse(
      await api.get(`/api/triggers/${triggerId}/personal-inference-authorization`)),
    // While the computer has still to agree, the answer changes there, not
    // here: read it again until it does, so nobody has to ask twice.
    refetchInterval: query => query.state.data?.status === 'local_consent_required' ? 5_000 : false,
  })
}

export const useSetPersonalAutomationAuthorization = (triggerId: string) => {
  const api = useApiClient(), queries = useQueryClient()
  return useMutation({ mutationFn: (input: { authorize: boolean; expectedRevision: number }) =>
    api.post<{ authorized: boolean; revision: number }>(
      `/api/triggers/${triggerId}/personal-inference-authorization`, input),
  // Settled only once the status is read again, so the switch never shows the old state in between.
  onSuccess: () => queries.invalidateQueries({ queryKey: triggerKeys.personalAuthorization(triggerId) }),
  })
}
