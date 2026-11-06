import { useQuery } from '@tanstack/react-query'
import { ExecutorSessionActionStatusSchema, type ExecutorSessionActionBody } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

export const useExecutorSessionAction = (executorId: string, sessionId: string, id?: string) => {
  const api = useApiClient()
  const path = `/api/executors/${executorId}/coding-sessions/${sessionId}/actions`
  const change = useMutation({ mutationFn: (body: ExecutorSessionActionBody) =>
    api.post(path, body, undefined, ExecutorSessionActionStatusSchema) })
  const status = useQuery({
    queryKey: [...executorKeys.sessionView(executorId, sessionId), 'action', id],
    queryFn: () => api.get(`${path}/${id}`, ExecutorSessionActionStatusSchema),
    enabled: Boolean(id), gcTime: 0, retry: false,
    refetchInterval: (query) => query.state.data?.state === 'pending' ? 1_000 : false,
  })
  return { change, status }
}
