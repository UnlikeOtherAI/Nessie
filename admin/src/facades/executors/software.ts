import { useQueryClient } from '@tanstack/react-query'
import { ExecutorSoftwareUpdateRequestSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

export const useUpdateExecutorSoftware = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (executorId: string) => client.post(
      `/api/executors/${executorId}/software/update`, {}, undefined, ExecutorSoftwareUpdateRequestSchema,
    ),
    onSuccess: () => cache.invalidateQueries({ queryKey: executorKeys.all }),
  })
}
