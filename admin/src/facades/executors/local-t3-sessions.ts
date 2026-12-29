import { displayT3Lists, resumeT3Lists } from '../../lib/resume-t3-lists'
import { devSnapshot } from '../../lib/dev-snapshots'
import { useMemo, useRef } from 'react'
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
  const queryKey = executorKeys.localT3Sessions(context.generation, executorId)
  const waiting = useRef(false)
  const query = useQuery({
    enabled,
    queryKey,
    ...devSnapshot(queryKey, T3SessionListsSchema, displayT3Lists, { keep: true }),
    queryFn: async () => {
      const incoming = await api.get(`/api/v1/executors/dev/machines/t3-sessions${computerFilter}`, T3SessionListsSchema)
      waiting.current = incoming.some(list => list.enabled && list.available && !list.serviceOnly && !list.snapshot)
      const previous = client.getQueryData<T3SessionList[]>(queryKey)
      return withT3OrganizeQueryReplies(client, context.generation, resumeT3Lists(previous, incoming))
    },
    refetchInterval: () => waiting.current ? 3000 : 10_000,
    refetchIntervalInBackground: false, placeholderData: undefined,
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
  // A refetch error retains the last successful value in memory. Project it
  // for display without mutating the live query or its sequence information.
  const readOnly = query.isError || query.isPaused || query.dataUpdatedAt === 0
  const saved = useMemo(() => readOnly && query.data ? displayT3Lists(query.data) : null,
    [query.data, readOnly])
  return { query: saved ? { ...query, data: saved } : query, readOnly, update }
}
