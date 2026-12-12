import { useQueryClient } from '@tanstack/react-query'
import type { AgentPortraitRedrawStarted, AgentPortraitRedrawSummary } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { agentPortraitKeys } from './keys'

const REDRAW_POLL_MS = 5_000

export const usePortraitRedrawSummary = (
  teamId: string | null,
  { enabled, polling }: { enabled: boolean; polling: boolean },
) =>
  useApiQuery<AgentPortraitRedrawSummary>({
    enabled: enabled && teamId !== null,
    path: '/api/v1/agents/agent-portraits/redraw',
    queryKey: agentPortraitKeys.redraw(teamId),
    refetchInterval: polling ? REDRAW_POLL_MS : false,
  })

export const useStartPortraitRedraw = () =>
  useApiMutation<AgentPortraitRedrawStarted>({
    invalidate: [agentPortraitKeys.all],
    mutationFn: (apiClient) => apiClient.post<AgentPortraitRedrawStarted>('/api/v1/agents/agent-portraits/redraw', {}),
  })

export const useRefreshPortraitRedraw = () => {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: agentPortraitKeys.all })
}
