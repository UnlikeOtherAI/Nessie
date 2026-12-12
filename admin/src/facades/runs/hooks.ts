import { useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { runKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from '../threads/keys'
import type { RunThinkingLog } from '../threads/thinking'
import { withSteeringInput, type RunSteeringInputView } from './steering'

// Cancel/continue invalidate the active-run list so a run's state refreshes
// wherever it is shown (the document-stream cancel control, budget-stop
// Continue notices).
export const useCancelRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<{ status: 'cancelled' | 'cancel_requested' }, Error, string>({
    mutationFn: (runId) => apiClient.post(`/api/v1/agents/runs/${runId}/cancel`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runKeys.active })
    },
  })
}

// Pause keeps the run's place where Stop abandons it: the loop writes a
// checkpoint at its next boundary and posts a notice whose Continue — or a
// reply — picks the work up again. A run that is not working has nothing to
// pause and the API refuses with a 409.
export const usePauseRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<unknown, Error, string>({
    mutationFn: (runId) => apiClient.post(`/api/v1/agents/runs/${runId}/pause`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runKeys.active })
    },
  })
}

// Resume a stopped run from its saved working state.
// The API refuses with a 409 whose message names the reason (already continued,
// agent busy, handoff-managed); callers surface that message verbatim rather
// than re-deriving meaning on the client.
export const useContinueRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<{ runId: string }, Error, string>({
    mutationFn: (runId) => apiClient.post(`/api/v1/agents/runs/${runId}/continue`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runKeys.active })
    },
  })
}

// A terminal local-host failure is repaired by minting a fresh run.  It does
// not replay the old attempt or reuse any provider receipt.
export const useRestartRun = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<{ run: { id: string; restartOfRunId: string; status: 'pending'; taskId: string } }, Error, string>({
    mutationFn: (runId) => apiClient.post(`/api/v1/agents/runs/${runId}/restart`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: runKeys.active })
    },
  })
}

// A thought steer: written into a working run's thought process, addressed to
// that run and kept only in its thought log. `id` is the client's retry key — a
// repeat answers with the same row — and the answer joins the open dialog's
// log at once, so its waiting row is the server's before the next read.
export const useSteerRun = (threadId: string | undefined) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation<RunSteeringInputView, Error, { content: string; id: string; runId: string }>({
    mutationFn: ({ runId, ...body }) => apiClient.post(`/api/v1/agents/runs/${runId}/steer`, body),
    onSuccess: (input) => {
      queryClient.setQueryData<RunThinkingLog>(
        threadKeys.runThinking(threadId, input.runId),
        (log) => (log ? withSteeringInput(log, input) : log),
      )
    },
  })
}
