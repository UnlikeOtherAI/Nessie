import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'

type Projection = {
  eligible: boolean; authorized: boolean; canWithdraw: boolean; expectedScope: string | null
  channel?: string; cadence?: { cron: string; timezone: string } | null
}

export function useWeeklyProjection(triggerId: string) {
  const api = useApiClient()
  const queries = useQueryClient()
  const url = `/api/triggers/${triggerId}/weekly-projection`
  const key = ['triggers', triggerId, 'weekly-projection'] as const
  const query = useQuery({ queryKey: key, queryFn: () => api.get<Projection>(url) })
  const change = useMutation({
    mutationFn: (input: { authorize: boolean; expectedScope: string }) => api.post(url, input),
    onSettled: () => queries.invalidateQueries({ queryKey: key }),
  })
  return { query, change }
}
