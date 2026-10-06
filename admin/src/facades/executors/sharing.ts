import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { ExecutorRenameSchema, ExecutorSharingViewSchema, type ExecutorSharingChange } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

export const useExecutorSharing = (executorId: string, teamId?: string) => {
  const client = useApiClient()
  return useQuery({
    // Never edit another machine's or team's sharing while this identity loads.
    placeholderData: undefined,
    queryKey: executorKeys.sharing(executorId, teamId), enabled: Boolean(teamId),
    queryFn: () => client.get(`/api/executors/${executorId}/sharing?teamId=${teamId}`, ExecutorSharingViewSchema),
  })
}

export const useUpdateExecutorSharing = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ executorId, ...body }: { executorId: string; teamId: string; change: ExecutorSharingChange }) =>
      client.put(`/api/executors/${executorId}/sharing`, body),
    onSuccess: () => cache.invalidateQueries({ queryKey: executorKeys.all }),
  })
}

/** A computer's name, changed by someone who manages it; every list naming it reads again. */
export const useRenameExecutor = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ executorId, label }: { executorId: string; label: string }) =>
      client.patch(`/api/executors/${executorId}`, { label }, undefined, ExecutorRenameSchema),
    onSuccess: () => cache.invalidateQueries({ queryKey: executorKeys.all }),
  })
}
