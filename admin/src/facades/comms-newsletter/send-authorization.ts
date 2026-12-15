import {
  NewsletterResumeProgressSchema,
  NewsletterSendAuthorizationSchema,
  type NewsletterResumeRequest,
} from '@nessie/schemas'
import { assertCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsNewsletterKeys } from './keys'

const path = (id: string) => `/api/v1/comms/newsletter/campaigns/${encodeURIComponent(id)}`

export const useNewsletterSendAuthorization = (id: string, enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => NewsletterSendAuthorizationSchema.parse(await api.get(`${path(id)}/send-authorization`)),
    queryKey: commsNewsletterKeys.sendAuthorization(id),
    refetchInterval: 4_000,
  })

export const useResumeNewsletter = () => {
  const context = useTeamContentContext()
  return useApiMutation({
    waitForInvalidation: true,
    invalidate: [commsNewsletterKeys.all],
    mutationFn: async (api, { id, ...input }: NewsletterResumeRequest & { id: string }) => {
      let reviewId = input.reviewId
      for (;;) {
        assertCurrentTeamContent(context)
        const result = NewsletterResumeProgressSchema.parse(
          await api.post(`${path(id)}/resume`, { ...input, ...(reviewId ? { reviewId } : {}) }),
        )
        assertCurrentTeamContent(context)
        if (result.complete) return result
        reviewId = result.reviewId
      }
    },
  })
}
