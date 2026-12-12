import { ApiClientError } from '@nessie/client-core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from './keys'
import type { RunThinkingLog } from './thinking'

// Kept apart from `hooks.ts`, which owns the SSE stream and reads
// `import.meta.env` at module scope: the thought-process dialog reads only
// this, and must not drag the stream in with it.

/**
 * The full log answers 404 to a viewer who may not read the run's thinking —
 * withheld the answer it produced, or not in its thread — and to a run that is
 * not this thread's: the same answer for both, and final for this read.
 */
export const isRunThinkingWithheld = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 404

// Full durable thought log for one run. The bubble's own state is lossy (and
// starts mid-run for anyone who joined late), so the dialog reads the record.
export const useRunThinkingLog = (
  threadId: string | undefined,
  runId: string | null,
) => {
  const apiClient = useApiClient()

  return useQuery<RunThinkingLog>({
    placeholderData: keepPreviousData,
    queryKey: threadKeys.runThinking(threadId, runId),
    queryFn: () => apiClient.get(`/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`),
    enabled: Boolean(threadId) && Boolean(runId),
    retry: (failures, error) => !isRunThinkingWithheld(error) && failures < 1,
  })
}
