import { useQuery } from '@tanstack/react-query'
import { DevFeaturesSchema, type DevFeatures } from '@nessie/schemas'
import { devSnapshot } from '../../lib/dev-snapshots'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { executorKeys } from './keys'

const OFF: DevFeatures = { otherSessions: false }

/** What Dev offers here. Everything stays off until the server says otherwise. */
export const useDevFeatures = (): DevFeatures => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const queryKey = executorKeys.devFeatures(context.generation)
  return useQuery({
    queryKey,
    ...devSnapshot(queryKey, DevFeaturesSchema),
    placeholderData: undefined,
    queryFn: () => api.get('/api/v1/executors/dev/features', DevFeaturesSchema),
  }).data ?? OFF
}
