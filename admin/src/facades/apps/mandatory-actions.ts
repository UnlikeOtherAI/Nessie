import { MandatoryAppSettingsSchema, PendingMandatoryActionSchema, type MandatoryScope } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { appKeys } from './keys'

const settingsPath = (id: string) => '/api/v1/integrations/apps/' + encodeURIComponent(id) + '/mandatory-actions'

export function usePendingMandatoryActions() {
  return useApiQuery({
    queryKey: appKeys.mandatoryPending,
    queryFn: (api) => api.get('/api/v1/integrations/mandatory-actions', PendingMandatoryActionSchema.array()),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}

export function useMandatoryAppSettings(id: string) {
  const settings = useApiQuery({
    queryKey: appKeys.mandatorySettings(id),
    queryFn: (api) => api.get(settingsPath(id), MandatoryAppSettingsSchema),
  })
  const save = useApiMutation({
    waitForInvalidation: true,
    invalidate: [appKeys.mandatory],
    mutationFn: (api, input: { scopeType: MandatoryScope; projectId?: string; required: boolean; sortOrder: number }) =>
      api.put(settingsPath(id), input),
  })
  return { settings, save }
}
