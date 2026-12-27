import { devSnapshot } from '../../lib/dev-snapshots'
import {
  ExecutorSessionViewResponseSchema,
  ExecutorCodingSessionCloseAcceptedSchema,
  ExecutorCodingSessionListResponseSchema,
  type ExecutorCodingSessionCloseBody,
  type ExecutorCodingSessionListResponse,
} from '@nessie/schemas'

import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { executorKeys } from './keys'
import { canReadCodingSessionReport, type ExecutorAccessViewWithLocalMcp } from './local-mcp'
import { createExecutorSessionTransport } from './session-transport'

// The coding sessions open on one machine, listed in its Local apps section
// (docs/executor-protocol/host-coding-sessions.md → "The executor page"). The
// server decides who may read the list, who may Close, and which driving
// agent it may name, so nothing here decides any of them.

/**
 * How often the list is read again while it is on screen. It is the
 * machine's last local-MCP report, which any heartbeat (every 20 s) may
 * replace, so an open section follows it at that pace: a session that ended
 * leaves, one that started arrives, "Closing…" goes when the report drops the
 * row, and each row's age moves on. Nothing is read while the section is not
 * mounted or the tab is in the background.
 */
export const EXECUTOR_CODING_SESSIONS_RECHECK_MS = 20_000

export const sessionViewSnapshot = (executorId: string, sessionId: string) =>
  devSnapshot(executorKeys.sessionView(executorId, sessionId), ExecutorSessionViewResponseSchema, view => ({
    ...view, canInteract: false, canShare: false, online: false, screen: null,
    conversation: view.conversation ? { ...view.conversation, requests: [] } : null,
  }))

export const useExecutorSessionView = (executorId: string, sessionId: string) =>
  useApiQuery({
    queryKey: executorKeys.sessionView(executorId, sessionId),
    queryFn: (apiClient) => createExecutorSessionTransport(apiClient, executorId, sessionId).view(),
    enabled: Boolean(executorId && sessionId),
    placeholderData: undefined,
    ...sessionViewSnapshot(executorId, sessionId),
    retry: false,
    refetchInterval: (query) => query.state.data?.transcriptVersion === 2 ? 5_000 : 1_000,
  })

/** Both the computer and the session page use the same management report.
 * A disabled query can still hold its previous rows and Close permission. */
export const useExecutorCodingSessions = (executorId: string, access: ExecutorAccessViewWithLocalMcp | undefined) => {
  const enabled = canReadCodingSessionReport(executorId, access)
  const report = useApiQuery<ExecutorCodingSessionListResponse>({
    enabled,
    // One machine's sessions are never listed, or closed, from another's page.
    placeholderData: undefined,
    queryKey: executorKeys.codingSessions(executorId),
    queryFn: (apiClient) => apiClient.get(
      `/api/v1/executors/${executorId}/coding-sessions`,
      ExecutorCodingSessionListResponseSchema,
    ),
    refetchInterval: EXECUTOR_CODING_SESSIONS_RECHECK_MS,
  })
  return enabled && report.isSuccess && !report.isPaused ? report.data : null
}

/**
 * The pairing owner's Close on one session. It stays pending until the list
 * has been read again, so the row goes straight from the press to the
 * server's "Closing…" — and a refusal because the session already left the
 * report re-reads the list too, which drops it.
 */
export const useCloseExecutorCodingSession = (executorId: string) =>
  useApiMutation({
    mutationFn: (apiClient, session: ExecutorCodingSessionCloseBody) => apiClient.post(
      `/api/v1/executors/${executorId}/coding-sessions/close`,
      session,
      undefined,
      ExecutorCodingSessionCloseAcceptedSchema,
    ),
    onSettled: (_data, _error, _vars, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: executorKeys.codingSessions(executorId) }),
  })
