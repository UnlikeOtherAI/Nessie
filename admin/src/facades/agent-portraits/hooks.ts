import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { AgentPortraitRedrawStarted, AgentPortraitRedrawSummary } from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { agentPortraitKeys } from './keys'

/** How often the summary is read again while a redraw is drawing in the background. */
const REDRAW_POLL_MS = 5_000

/**
 * What redrawing the selected team's portraits in its current style would do:
 * how many are free, how many are charged, how many are a person's own picture.
 * Read only by somebody who may start it, and again every few seconds while a
 * redraw they started is still drawing.
 */
export const usePortraitRedrawSummary = (
  teamId: string | null,
  { enabled, polling }: { enabled: boolean; polling: boolean },
) => {
  const apiClient = useApiClient()
  return useQuery<AgentPortraitRedrawSummary>({
    enabled: enabled && teamId !== null,
    queryFn: () => apiClient.get('/api/v1/agents/agent-portraits/redraw'),
    queryKey: agentPortraitKeys.redraw(teamId),
    refetchInterval: polling ? REDRAW_POLL_MS : false,
  })
}

/** Starts the redraw; each portrait changes as its drawing finishes. */
export const useStartPortraitRedraw = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiClient.post<AgentPortraitRedrawStarted>('/api/v1/agents/agent-portraits/redraw', {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: agentPortraitKeys.all })
    },
  })
}

/** After the style changes, what a redraw would do has changed with it. */
export const useRefreshPortraitRedraw = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: agentPortraitKeys.all })
}
