import { useQuery, useQueryClient } from '@tanstack/react-query'
import { T3SessionListsSchema, type T3SessionList } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { executorKeys } from './keys'
import { withT3OrganizeQueryReplies } from './t3-organize'

export const useLocalT3Sessions = (executorId?: string, enabled = true) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const client = useQueryClient()
  const prefix = executorKeys.localT3SessionsRoot(context.generation)
  const computerFilter = executorId ? `?executorId=${encodeURIComponent(executorId)}` : ''
  const query = useQuery({
    enabled,
    queryKey: executorKeys.localT3Sessions(context.generation, executorId),
    queryFn: async () => withT3OrganizeQueryReplies(client, context.generation,
      await api.get(`/api/v1/executors/dev/machines/t3-sessions${computerFilter}`, T3SessionListsSchema)),
    refetchInterval: query => query.state.data?.some(
      list => list.enabled && list.available && !list.serviceOnly && !list.snapshot,
    ) ? 3000 : 10_000,
    refetchIntervalInBackground: false, gcTime: 0, placeholderData: undefined,
  })
  const update = useMutation({
    mutationFn: (enabled: boolean) => api.put(`/api/v1/executors/${executorId}/t3-sessions`, { enabled }),
    onSuccess: async (_, enabled) => {
      await client.cancelQueries({ queryKey: prefix })
      client.setQueriesData<T3SessionList[]>({ queryKey: prefix }, lists =>
        lists?.map(item => item.executorId === executorId ? { ...item, enabled, snapshot: null } : item))
      await client.invalidateQueries({ queryKey: prefix })
    },
  })
  return { query, update }
}
