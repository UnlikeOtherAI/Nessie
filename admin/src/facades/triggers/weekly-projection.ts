import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { triggerKeys } from './keys'

type Projection = {
  eligible: boolean; authorized: boolean; canWithdraw: boolean; expectedScope: string | null
  channel?: string; cadence?: { cron: string; timezone: string } | null
}

export function useWeeklyProjection(triggerId: string) {
  const api = useApiClient()
  const queries = useQueryClient()
  const context = useTeamContentContext()
  const url = `/api/triggers/${triggerId}/weekly-projection`
  const key = triggerKeys.weeklyProjection(triggerId, context.generation)
  const query = useQuery({ queryKey: key, enabled: context.key !== null, placeholderData: () => undefined,
    queryFn: () => runInAdmittedTeamContent(context, () => api.get<Projection>(url)) })
  const change = useMutation({
    mutationKey: key,
    mutationFn: (input: { authorize: boolean; expectedScope: string }) => api.post(url, input),
    onSettled: () => queries.invalidateQueries({ queryKey: key }),
  })
  return { query, change }
}
