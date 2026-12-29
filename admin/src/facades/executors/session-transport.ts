import {
  ExecutorSessionActionStatusSchema, ExecutorSessionViewResponseSchema, ExecutorTranscriptPageSchema,
  type ExecutorSessionActionBody,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/** A temporary read failure can keep the last conversation on screen. */
export const isTemporarySessionReadFailure = (error: unknown) => {
  const status = (error as { status?: number } | null)?.status
  return status == null || status === 0 || status === 408 || status === 429 || status >= 500
}

/** The UI and page tools share these selected-team, server-authorized endpoints. */
export const createExecutorSessionTransport = (
  api: Pick<ApiClient, 'get' | 'post'>, executorId: string, sessionId: string,
) => {
  const base = `/api/v1/executors/${encodeURIComponent(executorId)}/coding-sessions/${encodeURIComponent(sessionId)}`
  return {
    view: () => api.get(`${base}/view?conversation=1`, ExecutorSessionViewResponseSchema),
    transcript: (after: number) => api.get(`${base}/transcript?after=${after}`, ExecutorTranscriptPageSchema),
    submit: (body: ExecutorSessionActionBody) => api.post(
      `${base}/actions`, body, undefined, ExecutorSessionActionStatusSchema,
    ),
    status: (id: string) => api.get(`${base}/actions/${encodeURIComponent(id)}`, ExecutorSessionActionStatusSchema),
  }
}
export type ExecutorSessionTransport = ReturnType<typeof createExecutorSessionTransport>
export type ExecutorSessionToolView = Awaited<ReturnType<ExecutorSessionTransport['view']>>
