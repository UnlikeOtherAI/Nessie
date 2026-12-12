import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  ExecutorSessionStartOptionsSchema,
  ExecutorSessionStartStatusSchema,
  type ExecutorSessionStartBody,
  type ExecutorSessionStartOptions,
} from '@nessie/schemas'

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

// Dev's New session (docs/standards/dev-section.md → "Starting a session").
// The server decides who may start, what the computer offers and what came of
// a start; nothing here decides any of them.

/**
 * What the form may offer. Only the computer's pairing owner is answered, so
 * anyone else reads `null` — a steady state that hides the doorway, not an error.
 */
export const useExecutorSessionStartOptions = (executorId: string) => {
  const api = useApiClient()
  return useQuery<ExecutorSessionStartOptions | null>({
    enabled: Boolean(executorId),
    placeholderData: undefined,
    queryKey: executorKeys.sessionStartOptions(executorId),
    queryFn: async () => {
      try {
        return await api.get(`/api/v1/executors/${executorId}/coding-sessions/start-options`,
          ExecutorSessionStartOptionsSchema)
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 404) return null
        throw error
      }
    },
    retry: false,
    // A computer going offline or being paused moves on its own heartbeat.
    refetchInterval: 20_000,
  })
}

const path = (executorId: string) => `/api/v1/executors/${executorId}/coding-sessions/starts`

/** The start. A retry sends the same id, which the server answers with the start it already made. */
export const useStartExecutorSession = (executorId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: ExecutorSessionStartBody) => api.post(path(executorId), body, undefined,
      ExecutorSessionStartStatusSchema),
    onSuccess: (status) => {
      queryClient.setQueryData(executorKeys.sessionStart(executorId, status.id), status)
    },
    // The dialog says every failure beside its form, so the app-wide toast stays out of it. A failed
    // start also means the form's picture of the computer may be stale: read what it offers again.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: executorKeys.sessionStartOptions(executorId) })
    },
  })
}

/** Where a start stands, read again while it is still on its way. */
export const useExecutorSessionStart = (executorId: string, id?: string) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(executorId && id),
    gcTime: 0,
    queryKey: executorKeys.sessionStart(executorId, id),
    queryFn: () => api.get(`${path(executorId)}/${id}`, ExecutorSessionStartStatusSchema),
    refetchInterval: (query) => {
      const state = query.state.data?.state
      return state === 'starting' || state === 'waiting_approval' ? 1_500 : false
    },
    retry: false,
  })
}
