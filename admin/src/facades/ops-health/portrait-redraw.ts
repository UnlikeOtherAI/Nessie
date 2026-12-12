import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AgentPortraitPlatformRedrawSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useIsSuperAdmin } from '../auth/hooks'
import { opsHealthKeys } from './keys'

const ROUTE = '/api/v1/agents/super/agent-portraits/redraw'
const planKey = [...opsHealthKeys.all, 'agent-portrait-redraw'] as const

/** What the operator's one-off redraw of every agent portrait would draw. */
export const usePlatformPortraitRedrawPlan = () => {
  const api = useApiClient()
  return useQuery({
    enabled: useIsSuperAdmin(),
    queryFn: () => api.get(ROUTE, AgentPortraitPlatformRedrawSchema),
    queryKey: planKey,
  })
}

export const useStartPlatformPortraitRedraw = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.post(ROUTE, {}, undefined, AgentPortraitPlatformRedrawSchema),
    onSuccess: () => client.invalidateQueries({ queryKey: planKey }),
  })
}
