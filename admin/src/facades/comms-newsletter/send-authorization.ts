import { useQuery, useQueryClient } from '@tanstack/react-query'
import { NewsletterSendAuthorizationSchema, NewsletterResumeProgressSchema,
  type NewsletterResumeRequest } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { commsNewsletterKeys } from './keys'

const path = (id: string) => `/api/comms/newsletter/campaigns/${encodeURIComponent(id)}`

/** Kept separate from the strict campaign wire used by installed clients. */
export const useNewsletterSendAuthorization = (id: string, enabled = true) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: [...commsNewsletterKeys.campaign(id), 'send-authorization'],
    refetchInterval: 4_000,
    queryFn: async () => NewsletterSendAuthorizationSchema.parse(await api.get(`${path(id)}/send-authorization`)) })
}

export const useResumeNewsletter = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const context = useTeamContentContext()
  return useMutation({
    mutationFn: async ({ id, ...input }: NewsletterResumeRequest & { id: string }) => {
      let reviewId = input.reviewId
      for (;;) {
        assertCurrentTeamContent(context)
        const result = NewsletterResumeProgressSchema.parse(await api.post(`${path(id)}/resume`, {
          ...input, ...(reviewId ? { reviewId } : {}),
        }))
        assertCurrentTeamContent(context)
        if (result.complete) return result
        reviewId = result.reviewId
      }
    },
    onSuccess: () => client.invalidateQueries({ queryKey: commsNewsletterKeys.all }),
  })
}
