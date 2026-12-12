import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AgentStoreReviewDecisionBody,
  AgentStoreReviewListResponse,
  AgentStoreReviewStatus,
  AgentStoreSubmissionDetail,
  AgentStoreSubmissionItemDetail,
} from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentStoreKeys } from './keys'

/**
 * A super-admin's review of public submissions
 * (docs/plans/2026-10-05-agent-store/04-ui.md §5). Every read is refused by
 * the server for anybody else; `enabled` only spares the request.
 */

const submissionPath = (versionId: string | undefined): string =>
  `/api/v1/agents/agent-store/review/${encodeURIComponent(versionId ?? '')}`

export const useAgentStoreReviewQueue = (status: AgentStoreReviewStatus, enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreReviewListResponse>({
    enabled,
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.review(status),
    queryFn: () => apiClient.get(`/api/v1/agents/agent-store/review?status=${status}`),
  })
}

export const useAgentStoreSubmission = (versionId: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreSubmissionDetail>({
    enabled: enabled && Boolean(versionId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.submission(versionId),
    queryFn: () => apiClient.get(submissionPath(versionId)),
  })
}

/** One item as a reviewer reads it — the prepared text and the kept findings' reasons; never the original. */
export const useAgentStoreSubmissionItem = (versionId: string | undefined, itemId: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreSubmissionItemDetail>({
    enabled: Boolean(versionId) && Boolean(itemId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.submissionItem(versionId, itemId),
    queryFn: () => apiClient.get(`${submissionPath(versionId)}/items/${encodeURIComponent(itemId ?? '')}`),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export const useDecideAgentStoreSubmission = (versionId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (body: AgentStoreReviewDecisionBody) => apiClient.post(`${submissionPath(versionId)}/decision`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentStoreKeys.all }),
  })
}
