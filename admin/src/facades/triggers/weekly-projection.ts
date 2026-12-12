import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { triggerKeys } from './keys'

export type Projection = {
  taskName?: string | null
  eligible: boolean; authorized: boolean; canWithdraw: boolean; expectedScope: string | null
  channel?: string; cadence?: { cron: string; timezone: string } | null
}

export function useOwnedWeeklyTasks(agentId: string) {
  const api = useApiClient()
  const context = useTeamContentContext()
  return useQuery({
    queryKey: triggerKeys.weeklyTasks(agentId, context.generation),
    enabled: context.key !== null, placeholderData: () => undefined,
    queryFn: () => runInAdmittedTeamContent(context, () =>
      api.get<(Projection & { id: string })[]>(`/api/v1/workflows/agents/${agentId}/weekly-projections`)),
  })
}

export function useWeeklyProjection(triggerId: string) {
  const api = useApiClient()
  const context = useTeamContentContext()
  const url = `/api/v1/workflows/triggers/${triggerId}/weekly-projection`
  const key = triggerKeys.weeklyProjection(triggerId, context.generation)
  return useQuery({ queryKey: key, enabled: context.key !== null, placeholderData: () => undefined,
    queryFn: () => runInAdmittedTeamContent(context, () => api.get<Projection>(url)) })
}

export function useChangeWeeklyProjection(
  triggerId: string, agentId?: string, onResult?: (wasRejected: boolean) => void,
) {
  const api = useApiClient()
  const queries = useQueryClient()
  const context = useTeamContentContext()
  const key = triggerKeys.weeklyProjection(triggerId, context.generation)
  const url = `/api/v1/workflows/triggers/${triggerId}/weekly-projection`
  return useMutation({
    mutationKey: key,
    mutationFn: (input: { authorize: boolean; expectedScope: string }) => api.post(url, input),
    onSettled: async (_data, error) => {
      onResult?.(error !== null)
      await queries.invalidateQueries({ queryKey: key })
      if (agentId) await queries.invalidateQueries({ queryKey: triggerKeys.weeklyTasks(agentId, context.generation) })
    },
  })
}
