import { ApiClientError } from '@nessie/client-core'
import { KnowledgeBodyDisclosureReviewSchema, type KnowledgeBodyDisclosureReview } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { knowledgeKeys } from './keys'

export const usePublishedBodyDisclosure = (pageId: string, open: boolean) => {
  const review = useApiQuery({
    enabled: open,
    queryFn: async (api) =>
      KnowledgeBodyDisclosureReviewSchema.parse(
        await api.get(`/api/v1/knowledge/pages/${pageId}/project-body-disclosure`),
      ),
    queryKey: knowledgeKeys.bodyDisclosure(pageId),
    staleTime: 0,
  })
  const share = useApiMutation({
    mutationFn: (api, current: KnowledgeBodyDisclosureReview) =>
      api.post(`/api/v1/knowledge/pages/${pageId}/project-body-disclosure`, {
        versionId: current.versionId,
        projectId: current.projectId,
        contentHash: current.contentHash,
        basisHash: current.basisHash,
      }),
    onSuccess: () => { void review.refetch() },
  })
  const revoke = useApiMutation({
    mutationFn: (api, grantId: string) => api.delete(`/api/v1/workflows/disclosure-grants/${grantId}`),
    onSuccess: () => { void review.refetch() },
  })
  return { review, share, revoke }
}

export const publishedBodyReviewIsStale = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 409 && error.code === 'DOCUMENT_BODY_DISCLOSURE_UNAVAILABLE'
