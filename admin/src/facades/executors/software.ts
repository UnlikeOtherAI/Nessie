import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExecutorSoftwareUpdateRequestSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { fetchComputerRecord } from './computers'
import { executorKeys } from './keys'

/** Only the mounted computer detail polls; ordinary inventory lists stay on their existing live events. */
export const useComputerSoftware = (executorId: string) => {
  const client = useApiClient()
  return useQuery({
    enabled: Boolean(executorId), placeholderData: undefined,
    queryKey: executorKeys.detail(executorId),
    queryFn: () => fetchComputerRecord(client, executorId),
    refetchInterval: query => query.state.data?.softwareUpdateRequested
      || ['checking', 'downloading', 'waiting', 'installing', 'restarting'].includes(query.state.data?.software?.phase ?? '')
      ? 2_000 : 15_000,
  })
}

export const useRequestComputerUpdate = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: ({ executorId, requestId }: { executorId: string; requestId: string }) =>
      client.post('/api/executors/' + executorId + '/software-update', { requestId }, undefined, ExecutorSoftwareUpdateRequestSchema),
    onSuccess: (_result, input) => cache.invalidateQueries({ queryKey: executorKeys.detail(input.executorId) }),
  })
}
