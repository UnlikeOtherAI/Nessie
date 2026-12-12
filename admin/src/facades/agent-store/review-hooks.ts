import type {
  AgentStoreReviewDecisionBody,
  AgentStoreReviewListResponse,
  AgentStoreReviewStatus,
  AgentStoreSubmissionDetail,
  AgentStoreSubmissionItemDetail,
} from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { agentStoreKeys } from './keys'

const submissionPath = (versionId: string | undefined): string =>
  `/api/v1/agents/agent-store/review/${encodeURIComponent(versionId ?? '')}`

export const useAgentStoreReviewQueue = (status: AgentStoreReviewStatus, enabled: boolean) =>
  useApiQuery<AgentStoreReviewListResponse>({
    enabled,
    keepPrevious: true,
    path: `/api/v1/agents/agent-store/review?status=${status}`,
    queryKey: agentStoreKeys.review(status),
  })

export const useAgentStoreSubmission = (versionId: string | undefined, enabled: boolean) =>
  useApiQuery<AgentStoreSubmissionDetail>({
    enabled: enabled && Boolean(versionId),
    keepPrevious: true,
    path: submissionPath(versionId),
    queryKey: agentStoreKeys.submission(versionId),
  })

export const useAgentStoreSubmissionItem = (versionId: string | undefined, itemId: string | undefined) =>
  useApiQuery<AgentStoreSubmissionItemDetail>({
    enabled: Boolean(versionId) && Boolean(itemId),
    keepPrevious: true,
    path: `${submissionPath(versionId)}/items/${encodeURIComponent(itemId ?? '')}`,
    queryKey: agentStoreKeys.submissionItem(versionId, itemId),
    staleTime: Number.POSITIVE_INFINITY,
  })

export const useDecideAgentStoreSubmission = (versionId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.all],
    mutationFn: (api, body: AgentStoreReviewDecisionBody) =>
      api.post(`${submissionPath(versionId)}/decision`, body),
  })
