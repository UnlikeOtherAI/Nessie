import { useQuery } from '@tanstack/react-query'
import { KnowledgeBodyDisclosureReviewSchema, type KnowledgeBodyDisclosureReview } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'

export const usePublishedBodyDisclosure = (pageId: string, open: boolean) => {
  const api = useApiClient()
  const review = useQuery({
    queryKey: ['knowledge-body-disclosure', pageId], enabled: open, staleTime: 0,
    queryFn: async () => KnowledgeBodyDisclosureReviewSchema.parse(await api.get(
      `/api/knowledge-base/pages/${pageId}/project-body-disclosure`,
    )),
  })
  const share = useMutation({
    mutationFn: (current: KnowledgeBodyDisclosureReview) => api.post(
      `/api/knowledge-base/pages/${pageId}/project-body-disclosure`,
      { versionId: current.versionId, projectId: current.projectId,
        contentHash: current.contentHash, basisHash: current.basisHash },
    ), onSuccess: () => { void review.refetch() },
  })
  const revoke = useMutation({
    mutationFn: (grantId: string) => api.delete(`/api/disclosure-grants/${grantId}`),
    onSuccess: () => { void review.refetch() },
  })
  return { review, share, revoke }
}
