import { MandatoryAppSettingsSchema, PendingMandatoryActionSchema, type MandatoryScope } from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { appKeys } from './keys'

const settingsPath = (id: string) => '/api/v1/integrations/apps/' + encodeURIComponent(id) + '/mandatory-actions'

export function usePendingMandatoryActions() {
  // Required apps are the team's own; a guest of one project is never asked to connect them.
  const guest = useAuthSession().me?.context.standing === 'guest'
  return useApiQuery({
    enabled: !guest,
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
