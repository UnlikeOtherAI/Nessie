import { useCallback } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { z } from 'zod'
import {
  FolderSyncComputersResponseSchema,
  FolderSyncResolveConflictResponseSchema,
  FolderSyncStatusResponseSchema,
  type FolderSyncConflictResolution,
  type FolderSyncStatusResponse,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { executorKeys } from './keys'

// A computer's document sync (docs/standards/folder-sync.md → "Person
// routes"). The server decides who may read it, who may change it and who
// sees file names; nothing here decides any of them. Changes reach an open
// screen through the shell's `executor.folder_sync` frame (realtime.ts), so
// nothing here polls.

/** The changes a person makes from the Sync tab, by route. */
export type FolderSyncTransition = 'disable' | 'pause' | 'reauthorize' | 'resume'

/** The refusals that mean "this screen is out of date": the screen reads it again. */
const STALE_CODES = new Set(['EXECUTOR_FOLDER_SYNC_STATE_INVALID', 'EXECUTOR_FOLDER_SYNC_HELD_DELETES_CHANGED'])

export const isStaleFolderSyncRefusal = (error: unknown): boolean =>
  error instanceof ApiClientError && error.code !== undefined && STALE_CODES.has(error.code)

/**
 * One computer's sync for its Sync tab. `enabled` is whether the computer can
 * sync at all (a private computer); a reader the server does not answer —
 * neither its owner nor an organisation administrator — gets an error, and the
 * page shows no Sync tab.
 */
export const useFolderSyncStatus = (executorId: string, enabled: boolean) =>
  useApiQuery<FolderSyncStatusResponse>({
    enabled: enabled && Boolean(executorId),
    placeholderData: undefined,
    queryKey: executorKeys.folderSync(executorId),
    queryFn: (apiClient) => apiClient.get(
      `/api/v1/executors/${executorId}/folder-sync`, FolderSyncStatusResponseSchema,
    ),
    retry: false,
  })

/** The reader's own computers in the selected team that have asked to sync, or do. */
export const useFolderSyncComputers = (enabled = true) =>
  useApiQuery({
    enabled,
    queryKey: executorKeys.folderSyncComputers,
    queryFn: (apiClient) => apiClient.get('/api/v1/executors/folder-sync', FolderSyncComputersResponseSchema),
    staleTime: 30_000,
  })

/**
 * Every change the Sync tab makes. Each answers the sync as it now is, which
 * replaces the screen's copy; a refusal because the screen was out of date
 * reads it again, so the next press acts on what the person now sees.
 */
export const useFolderSyncActions = (executorId: string) => {
  const base = `/api/v1/executors/${executorId}/folder-sync`
  const refresh = (queryClient: QueryClient) => Promise.all([
    queryClient.invalidateQueries({ queryKey: executorKeys.folderSync(executorId) }),
    queryClient.invalidateQueries({ queryKey: executorKeys.folderSyncComputers }),
  ])
  const settle = {
    onSuccess: (status: FolderSyncStatusResponse, _vars: unknown, { queryClient }: { queryClient: QueryClient }) => {
      queryClient.setQueryData(executorKeys.folderSync(executorId), status)
      void queryClient.invalidateQueries({ queryKey: executorKeys.folderSyncComputers })
    },
    onError: (error: Error, _vars: unknown, { queryClient }: { queryClient: QueryClient }) => {
      if (isStaleFolderSyncRefusal(error)) void refresh(queryClient)
    },
  }
  const confirm = useApiMutation<FolderSyncStatusResponse, void>({
    mutationFn: (apiClient) => apiClient.post(`${base}/confirm`, {}, undefined, FolderSyncStatusResponseSchema),
    ...settle,
  })
  const transition = useApiMutation<FolderSyncStatusResponse, FolderSyncTransition>({
    mutationFn: (apiClient, change) =>
      apiClient.post(`${base}/${change}`, {}, undefined, FolderSyncStatusResponseSchema),
    ...settle,
  })
  const heldDeletes = useApiMutation<FolderSyncStatusResponse, { batchId: string; decision: 'confirm' | 'restore' }>({
    mutationFn: (apiClient, input) =>
      apiClient.post(`${base}/held-deletes/${input.decision}`, { batchId: input.batchId }, undefined,
        FolderSyncStatusResponseSchema),
    ...settle,
  })
  const resolve = useApiMutation({
    mutationFn: (
      apiClient,
      input: { conflictId: string; expectedOccurredAt: string; resolution: FolderSyncConflictResolution },
    ) =>
      apiClient.post(`${base}/conflicts/${input.conflictId}/resolve`, {
        expectedOccurredAt: input.expectedOccurredAt, resolution: input.resolution,
      }, undefined, FolderSyncResolveConflictResponseSchema),
    // The row moved to resolving (or closed), or it changed under the screen:
    // either way the list is the server's to redraw. An own onError also keeps
    // the app-wide toast quiet; the page shows the refusal on its error line.
    onError: (_error, _vars, { queryClient }) => { void refresh(queryClient) },
    onSuccess: (_data, _vars, { queryClient }) => { void refresh(queryClient) },
  })
  return {
    confirm,
    heldDeletes,
    pending: [confirm, transition, heldDeletes, resolve].some((mutation) => mutation.isPending),
    resolve,
    transition,
  }
}

const SyncedPageSchema = z.object({ id: z.string(), spaceId: z.string(), title: z.string() })

/**
 * Where a conflicted document lives, read when the owner presses Open, so the
 * desktop app can open it in a window of its own. Null when the reader cannot
 * open it (any refusal), and the caller falls back to the Documents link,
 * which asks the same question again.
 */
export const useLocateSyncedDocument = () => {
  const apiClient = useApiClient()
  return useCallback((pageId: string) => apiClient
    .get(`/api/v1/knowledge/pages/${encodeURIComponent(pageId)}`, SyncedPageSchema)
    .catch(() => null), [apiClient])
}
