import { ApiClientError } from '@nessie/client-core'
import { useQuery } from '@tanstack/react-query'
import { KnowledgeBodyDisclosureReviewSchema, type KnowledgeBodyDisclosureReview } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { knowledgeKeys } from './keys'

export const usePublishedBodyDisclosure = (pageId: string, open: boolean) => {
  const api = useApiClient()
  const review = useQuery({
    queryKey: knowledgeKeys.bodyDisclosure(pageId), enabled: open, staleTime: 0,
    queryFn: async () => KnowledgeBodyDisclosureReviewSchema.parse(await api.get(
      `/api/v1/knowledge/pages/${pageId}/project-body-disclosure`,
    )),
  })
  const share = useMutation({
    mutationFn: (current: KnowledgeBodyDisclosureReview) => api.post(
      `/api/v1/knowledge/pages/${pageId}/project-body-disclosure`,
      { versionId: current.versionId, projectId: current.projectId,
        contentHash: current.contentHash, basisHash: current.basisHash },
    ), onSuccess: () => { void review.refetch() },
  })
  const revoke = useMutation({
    mutationFn: (grantId: string) => api.delete(`/api/v1/workflows/disclosure-grants/${grantId}`),
    onSuccess: () => { void review.refetch() },
  })
  return { review, share, revoke }
}

export const publishedBodyReviewIsStale = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 409 && error.code === 'DOCUMENT_BODY_DISCLOSURE_UNAVAILABLE'
