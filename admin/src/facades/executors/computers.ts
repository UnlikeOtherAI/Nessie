import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  EXECUTOR_CODING_SESSION_OPEN_STATUSES, ExecutorHostSessionListSchema, ExecutorRecordResponseSchema,
  ExecutorViewerAccessSchema, MAX_PAGE_LIMIT,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'
import type { ApiClient } from '../../lib/api-client'

/** One record fetch for software status, owner confirmation and connection checks. */
export const fetchComputerRecord = (client: ApiClient, executorId: string) =>
  client.get(`/api/executors/${executorId}`, ExecutorRecordResponseSchema)

/**
 * A computer as a list read returns it: always with how the reader reaches it.
 * A single-computer read carries no `viewerAccess`, so only the lists require
 * it — and a list from a server that predates it fails as a read the page can
 * retry rather than guessing who shared what.
 */
export const ExecutorListRecordSchema = ExecutorRecordResponseSchema.extend({
  viewerAccess: ExecutorViewerAccessSchema,
})

/** Whether the reader has set up a computer of their own, across every page of the list. */
export const useOwnComputerCount = () => {
  const client = useApiClient()
  return useQuery({
    queryKey: executorKeys.ownCount,
    queryFn: async () => (await client.getPage(
      '/api/executors?index=1&ownership=mine&limit=1', ExecutorListRecordSchema.array(),
    )).meta?.total ?? 0,
  })
}

/**
 * How many sessions the reader can open are running on each computer. One
 * read of the sessions they can open, newest report first and as many as one
 * page holds: a running session reports continually, so it is never behind a
 * full page of ones that stopped.
 */
export const useRunningSessionCounts = () => {
  const client = useApiClient()
  return useQuery({
    queryKey: executorKeys.runningSessions,
    queryFn: async () => {
      const sessions = await client.get(`/api/executor-sessions?limit=${MAX_PAGE_LIMIT}`, ExecutorHostSessionListSchema)
      const counts = new Map<string, number>()
      for (const session of sessions) {
        if (!EXECUTOR_CODING_SESSION_OPEN_STATUSES.has(session.status)) continue
        counts.set(session.executorId, (counts.get(session.executorId) ?? 0) + 1)
      }
      return counts
    },
    refetchInterval: 15_000,
  })
}

/**
 * Whether the computer the reader paired needs their confirmation to restore
 * its owner proof. Only the owner's single read answers it, so nobody else asks.
 */
export const useComputerOwnerConfirmation = (executorId: string, owner: boolean) => {
  const client = useApiClient()
  return useQuery({
    enabled: owner,
    queryKey: executorKeys.detail(executorId),
    queryFn: () => fetchComputerRecord(client, executorId),
    select: (record) => record.ownerConfirmationNeeded === true,
  })
}

/** The owner confirms the computer is theirs from this session; every read of it is asked again. */
export const useConfirmComputerOwner = () => {
  const client = useApiClient()
  const cache = useQueryClient()
  return useMutation({
    mutationFn: (executorId: string) => client.post(`/api/executors/${executorId}/owner-confirmation`, {}),
    onSuccess: () => cache.invalidateQueries({ queryKey: executorKeys.all }),
  })
}

/**
 * A computer that was just added, read every three seconds until it is
 * heard from: the moment it answers is the moment "Testing the connection"
 * becomes "Computer connected".
 */
export const useComputerConnection = (executorId: string | null) => {
  const client = useApiClient()
  return useQuery({
    enabled: executorId !== null,
    queryKey: executorKeys.pairingStatus(executorId),
    // A previous computer's answer must never mark a fresh one as connected.
    placeholderData: undefined,
    queryFn: () => fetchComputerRecord(client, executorId as string),
    refetchInterval: (query) => (['online', 'revoked'].includes(query.state.data?.status ?? '') ? false : 3_000),
    retry: false,
  })
}
