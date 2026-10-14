import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PersonalAutomationAuthorizationStatusSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { triggerKeys } from './keys'

export const usePersonalAutomationAuthorization = (triggerId: string, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ queryKey: triggerKeys.personalAuthorization(triggerId), enabled,
    queryFn: async () => PersonalAutomationAuthorizationStatusSchema.parse(
      await api.get(`/api/triggers/${triggerId}/personal-inference-authorization`)),
  })
}

export const useSetPersonalAutomationAuthorization = (triggerId: string) => {
  const api = useApiClient(), queries = useQueryClient()
  return useMutation({ mutationFn: (input: { authorize: boolean; expectedRevision: number }) =>
    api.post<{ authorized: boolean; revision: number }>(
      `/api/triggers/${triggerId}/personal-inference-authorization`, input),
  onSuccess: () => { void queries.invalidateQueries({ queryKey: triggerKeys.personalAuthorization(triggerId) }) },
  })
}
