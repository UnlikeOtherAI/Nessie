import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ExecutorIMessageStatusSchema, type ExecutorIMessageStatus, type ExecutorIMessageSwitchRequest,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { executorKeys } from './keys'

// iMessage on a Mac (docs/standards/imessage.md). Only the computer's own
// owner is answered; the server decides that, and what the Mac reports. Every
// heartbeat announces the computer's status, which re-reads this (realtime.ts).

/** One Mac's iMessage, for the owner reading its Overview. */
export const useExecutorIMessage = (executorId: string, enabled: boolean) => {
  const apiClient = useApiClient()
  return useQuery({
    enabled: enabled && Boolean(executorId),
    queryKey: executorKeys.imessage(executorId),
    queryFn: (): Promise<ExecutorIMessageStatus> => apiClient.get(
      `/api/executors/${executorId}/imessage`, ExecutorIMessageStatusSchema,
    ),
    retry: false,
  })
}

/** The owner's switch, address and where messages go; the answer replaces the screen's copy. */
export const useExecutorIMessageSwitch = (executorId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (change: ExecutorIMessageSwitchRequest) => apiClient.put(
      `/api/executors/${executorId}/imessage`, change, undefined, ExecutorIMessageStatusSchema,
    ),
    onSuccess: (status: ExecutorIMessageStatus) => {
      queryClient.setQueryData(executorKeys.imessage(executorId), status)
    },
    // The panel shows the refusal on its own line, and reads the state again.
    onError: () => { void queryClient.invalidateQueries({ queryKey: executorKeys.imessage(executorId) }) },
  })
}
