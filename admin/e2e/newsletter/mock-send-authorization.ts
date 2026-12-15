import { NewsletterResumeRequestSchema, NewsletterSendAuthorizationSchema,
  NewsletterResumeProgressSchema } from '@nessie/schemas'
import { parse, Refusal, route, type MockRoute } from './mock-http'
import type { MockState, Scenario } from './mock-state'

/** Exact request/response contracts for the existing sending-progress repair journey. */
export const sendAuthorizationRoutes = (state: MockState, scenario: ReadonlySet<Scenario>): MockRoute[] => {
  const root = '/api/v1/comms/newsletter/campaigns'
  const epochId = '70000000-0000-4000-8000-000000000001'
  const reviewId = '70000000-0000-4000-8000-000000000002'
  const resumed = new Set<string>()
  let checked = 0
  let expiredOnce = false
  return [
    route('GET', new RegExp(`^${root}/([^/]+)/send-authorization$`), ({ params }) => {
      const campaign = state.campaigns.find(row => row.id === params[0])
      if (!campaign) throw new Refusal(404, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')
      if (scenario.has('permission-failing')) throw new Refusal(503, 'CRM_UNAVAILABLE')
      return NewsletterSendAuthorizationSchema.parse({ epochId, contentRevision: campaign.contentRevision,
        pendingRecipients: Math.max(0, (campaign.counts?.recipients ?? 0) - (campaign.counts?.sent ?? 0)),
        deliveryInProgress: scenario.has('permission-inflight'),
        status: resumed.has(campaign.id) ? 'active' : scenario.has('permission-unavailable') ? 'unavailable'
          : scenario.has('permission-required') || scenario.has('permission-inflight') ? 'required' : 'active' })
    }),
    route('POST', new RegExp(`^${root}/([^/]+)/resume$`), ({ body, params }) => {
      const input = parse(NewsletterResumeRequestSchema, body, 'Resume confirmation')
      const campaign = state.campaigns.find(row => row.id === params[0])
      if (!campaign) throw new Refusal(404, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')
      if (input.expectedEpochId !== epochId || input.contentRevision !== campaign.contentRevision
        || input.senderConnectionId !== campaign.sender?.connectionId
        || input.senderAddress !== campaign.sender?.address
        || input.reviewId && input.reviewId !== reviewId) throw new Refusal(409, 'NEWSLETTER_CONTENT_CONFLICT')
      if (scenario.has('permission-expired') && !expiredOnce) {
        expiredOnce = true
        throw new Refusal(409, 'NEWSLETTER_AUDIENCE_NOT_READY', { resumeReviewExpired: true })
      }
      const total = Math.max(0, (campaign.counts?.recipients ?? 0) - (campaign.counts?.sent ?? 0))
      checked = Math.min(total, checked + 16)
      const complete = checked === total
      if (complete) resumed.add(campaign.id)
      return NewsletterResumeProgressSchema.parse({ reviewId, complete, checked, total })
    }),
  ]
}
