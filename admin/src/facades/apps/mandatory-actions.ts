import { useQuery, useQueryClient } from '@tanstack/react-query'
import { MandatoryAppSettingsSchema, PendingMandatoryActionSchema, type MandatoryScope } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

export const mandatoryActionKey = ['mandatory-actions'] as const
const settingsPath = (id: string) => '/api/apps/' + encodeURIComponent(id) + '/mandatory-actions'

export function usePendingMandatoryActions() {
  const api = useApiClient()
  return useQuery({
    queryKey: [...mandatoryActionKey, 'pending'],
    queryFn: () => api.get('/api/mandatory-actions', PendingMandatoryActionSchema.array()),
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}

export function useMandatoryAppSettings(id: string) {
  const api = useApiClient()
  const client = useQueryClient()
  const settings = useQuery({
    queryKey: [...mandatoryActionKey, 'settings', id],
    queryFn: () => api.get(settingsPath(id), MandatoryAppSettingsSchema),
  })
  const save = useMutation({
    mutationFn: (input: { scopeType: MandatoryScope; projectId?: string; required: boolean; sortOrder: number }) =>
      api.put(settingsPath(id), input),
    onSuccess: () => client.invalidateQueries({ queryKey: mandatoryActionKey }),
  })
  return { settings, save }
}
