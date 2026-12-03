import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runKeys } from './keys'

const StartedBy = z.array(z.object({
  deliveryId: z.string().uuid(),
  triggerId: z.string().uuid(),
  name: z.string().nullable(),
  privateManualStart: z.boolean().optional(),
}))

export const useRunStartedBy = (runId: string) => {
  const api = useApiClient()
  const scope = useTeamContentContext()
  return useQuery({
    queryKey: runKeys.startedBy(scope.generation, runId),
    queryFn: async () => StartedBy.parse(await api.get(`/api/runs/${runId}/started-by`)),
    gcTime: 0,
    retry: false,
  })
}
