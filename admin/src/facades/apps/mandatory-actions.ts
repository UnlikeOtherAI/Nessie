import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MandatoryAppSettingsSchema, PendingMandatoryActionSchema, type MandatoryScope } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { appKeys } from './keys'

const settingsPath = (id: string) => '/api/v1/integrations/apps/' + encodeURIComponent(id) + '/mandatory-actions'

export function usePendingMandatoryActions() {
  const api = useApiClient()
  return useQuery({
    queryKey: appKeys.mandatoryPending,
    queryFn: () => api.get('/api/v1/integrations/mandatory-actions', PendingMandatoryActionSchema.array()),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}

export function useMandatoryAppSettings(id: string) {
  const api = useApiClient()
  const client = useQueryClient()
  const settings = useQuery({
    queryKey: appKeys.mandatorySettings(id),
    queryFn: () => api.get(settingsPath(id), MandatoryAppSettingsSchema),
  })
  const save = useMutation({
    mutationFn: (input: { scopeType: MandatoryScope; projectId?: string; required: boolean; sortOrder: number }) =>
      api.put(settingsPath(id), input),
    onSuccess: () => client.invalidateQueries({ queryKey: appKeys.mandatory }),
  })
  return { settings, save }
}
