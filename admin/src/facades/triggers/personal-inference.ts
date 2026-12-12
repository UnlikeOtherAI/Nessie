import { PersonalAutomationAuthorizationStatusSchema } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { triggerKeys } from './keys'

export const usePersonalAutomationAuthorization = (triggerId: string, enabled: boolean) =>
  useApiQuery({
    enabled,
    queryKey: triggerKeys.personalAuthorization(triggerId),
    queryFn: async (api) => PersonalAutomationAuthorizationStatusSchema.parse(
      await api.get(`/api/v1/workflows/triggers/${triggerId}/personal-inference-authorization`)),
    // While the computer has still to agree, the answer changes there, not
    // here: read it again until it does, so nobody has to ask twice.
    refetchInterval: query => query.state.data?.status === 'local_consent_required' ? 5_000 : false,
  })

export const useSetPersonalAutomationAuthorization = (triggerId: string) =>
  useApiMutation<{ authorized: boolean; revision: number }, { authorize: boolean; expectedRevision: number }>({
    mutationFn: (api, input) =>
      api.post(`/api/v1/workflows/triggers/${triggerId}/personal-inference-authorization`, input),
    // Settled only once the status is read again, so the switch never shows the old state in between.
    waitForInvalidation: true,
    invalidate: [triggerKeys.personalAuthorization(triggerId)],
  })
