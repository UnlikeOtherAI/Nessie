import { useApiMutation } from '../shared/api-hooks'
import { threadKeys } from '../threads/keys'
import type { RunThinkingLog } from '../threads/thinking'
import { runKeys } from './keys'
import { withSteeringInput, type RunSteeringInputView } from './steering'

const useRunAction = <TData = unknown>(action: 'cancel' | 'pause' | 'continue' | 'restart') =>
  useApiMutation<TData, string>({
    invalidate: [runKeys.active],
    mutationFn: (apiClient, runId) => apiClient.post<TData>(`/api/v1/agents/runs/${runId}/${action}`),
  })

export const useCancelRun = () => useRunAction<{ status: 'cancelled' | 'cancel_requested' }>('cancel')
export const usePauseRun = () => useRunAction('pause')
export const useContinueRun = () => useRunAction<{ runId: string }>('continue')
export const useRestartRun = () =>
  useRunAction<{ run: { id: string; restartOfRunId: string; status: 'pending'; taskId: string } }>('restart')

export const useSteerRun = (threadId: string | undefined) =>
  useApiMutation<RunSteeringInputView, { content: string; id: string; runId: string }>({
    mutationFn: (apiClient, { runId, ...body }) => apiClient.post<RunSteeringInputView>(`/api/v1/agents/runs/${runId}/steer`, body),
    onSuccess: (input, _vars, { queryClient }) => {
      queryClient.setQueryData<RunThinkingLog>(
        threadKeys.runThinking(threadId, input.runId),
        (log) => (log ? withSteeringInput(log, input) : log),
      )
    },
  })
