import { devSnapshot } from '../../lib/dev-snapshots'
import {
  DevModelPreferencesResponseSchema,
  type DevModelPreferencesResponse,
  type DevModelPreferencesUpdateBody,
} from '@nessie/schemas/dev-model-preferences'

import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { devKeys } from './keys'

const useContextKey = () => String(useTeamContentContext().generation)

export const useDevModelPreferences = (enabled = true) => {
  const context = useContextKey()
  return useApiQuery({
    enabled,
    queryFn: (api) => api.get('/api/v1/executors/dev/model-preferences', DevModelPreferencesResponseSchema),
    queryKey: devKeys.modelPreferences(context),
    ...devSnapshot(devKeys.modelPreferences(context), DevModelPreferencesResponseSchema, data => ({
      ...data, canEdit: false,
    })),
  })
}

export const useSaveDevModelPreferences = () => {
  const context = useContextKey()
  return useApiMutation<DevModelPreferencesResponse, DevModelPreferencesUpdateBody>({
    invalidate: [devKeys.modelPreferences(context)],
    mutationFn: (api, body) =>
      api.put('/api/v1/executors/dev/model-preferences', body, undefined, DevModelPreferencesResponseSchema),
  })
}
