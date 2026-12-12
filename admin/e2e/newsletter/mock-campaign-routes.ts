import { sendAuthorizationRoutes } from './mock-send-authorization'
import {
  CommsContactListDeleteInputSchema,
  NewsletterAudienceRequestSchema,
  NewsletterCampaignCreateSchema,
  NewsletterCampaignUpdateSchema,
  NewsletterContentWriteSchema,
  NewsletterDuplicateSchema,
  NewsletterRecipientQuerySchema,
  NewsletterResendSchema,
  NewsletterScheduleSchema,
  NewsletterSendSchema,
  NewsletterTestSchema,
  emptyNewsletterDocument,
  emptyNewsletterSkipped,
  newsletterMissingSteps,
  newsletterPictureIds,
  type NewsletterCampaign,
  type NewsletterEmailDocument,
  type UiLanguage,
} from '@nessie/schemas'

import { NOW, NOW_ISO, freshCounts, reportFor, sendContextFor } from './mock-data'
import { Refusal, created, deleted, parse, route, type MockRoute } from './mock-http'
import { recipientPage } from './mock-recipients'
import {
  nextId, readAudience, recipientsOf, settledAudience, summaryOf, type MockState, type Scenario,
} from './mock-state'

const ROOT = '/api/v1/comms/newsletter/campaigns'
const one = (tail = '') => new RegExp(`^${ROOT}/([^/]+)${tail}$`)

/** The first of a send's people the mail server has taken when the fixture looks: the send stays at that moment. */
const SENT_SO_FAR = 400

/**
 * Every campaign route of the contract (docs/standards/newsletter.md), over
 * the fixture's own rows. Each write is read with the contract's schema and
 * refused with the contract's code, as the API would.
 */
export const campaignRoutes = (state: MockState, scenario: ReadonlySet<Scenario>): MockRoute[] => {
  const find = (id: string | undefined): NewsletterCampaign => {
    const campaign = state.campaigns.find((row) => row.id === id)
    if (!campaign) throw new Refusal(404, 'NEWSLETTER_CAMPAIGN_NOT_FOUND')
    return campaign
  }
  const put = (campaign: NewsletterCampaign): NewsletterCampaign => {
    state.campaigns = state.campaigns.map((row) => (row.id === campaign.id ? campaign : row))
    return campaign
  }
  const draft = (id: string | undefined): NewsletterCampaign => {
    const campaign = find(id)
    if (campaign.status !== 'draft') throw new Refusal(409, 'NEWSLETTER_NOT_DRAFT')
    return campaign
  }
  type Fresh = Partial<NewsletterCampaign> & { content: NewsletterEmailDocument; name: string }
  const add = (fields: Fresh): NewsletterCampaign => {
    // A new campaign is from whoever the last one was from, so a monthly letter needs no choosing.
    const last = state.campaigns.find((row) => row.sender !== null)
    const campaign: NewsletterCampaign = {
      agentId: null, completedAt: null, contentRevision: 1, counts: null, createdAt: NOW_ISO,
      fromName: last?.fromName ?? '', hasContent: fields.content.content.length > 0, id: nextId(state, '3'), listId: null,
      paused: null, previewText: '', resend: null, scheduledFor: null, sendContext: null,
      sender: state.senders.find((row) => row.connectionId === last?.sender?.connectionId) ?? null, sentAt: null,
      status: 'draft', subject: '', updatedAt: NOW_ISO, ...fields,
    }
    state.campaigns = [campaign, ...state.campaigns]
    return campaign
  }
  /** The email's pictures must still be files in the folder; `picture-gone` is the switch where one is not. */
  const picturesThere = (campaign: NewsletterCampaign) => {
    const pictureIds = newsletterPictureIds(campaign.content)
    if (scenario.has('picture-gone') && pictureIds.length > 0) {
      throw new Refusal(409, 'NEWSLETTER_PICTURE_UNAVAILABLE', { pictureIds })
    }
  }
  /** What Send and Schedule both require before anything is fixed (the standard's "Admission"). */
  const admit = (id: string | undefined, language: UiLanguage) => {
    const campaign = draft(id)
    const missing = newsletterMissingSteps(campaign)
    if (missing.length > 0) throw new Refusal(409, 'NEWSLETTER_NOT_READY', { missing })
    picturesThere(campaign)
    // `list-moved`: somebody joined the list after it was read, once, so the first send finds the read stale.
    if (scenario.has('list-moved') && !state.moved) {
      state.moved = true
      state.audiences.delete(campaign.id)
    }
    const audience = settledAudience(state, campaign)
    if (!audience) throw new Refusal(409, 'NEWSLETTER_AUDIENCE_NOT_READY')
    if (audience.recipients === 0) throw new Refusal(409, 'NEWSLETTER_NOBODY_TO_SEND_TO')
    return { audience, campaign, sendContext: { ...sendContextFor(campaign.content), language } }
  }

  return [
    ...sendAuthorizationRoutes(state, scenario),
    route('GET', new RegExp(`^${ROOT}$`), () => ({ campaigns: state.campaigns.map(summaryOf) })),
    route('POST', new RegExp(`^${ROOT}$`), ({ body }) => {
      const input = parse(NewsletterCampaignCreateSchema, body, 'New campaign')
      if (input.listId && !state.lists.some((list) => list.id === input.listId)) throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      const start = input.start
      const content = start.kind === 'blank' ? emptyNewsletterDocument()
        : start.kind === 'content' ? start.content
          : start.kind === 'campaign' ? structuredClone(find(start.campaignId).content)
            : structuredClone(state.templates.find((row) => row.id === start.templateId)?.content)
      if (!content) throw new Refusal(404, 'NEWSLETTER_TEMPLATE_NOT_FOUND')
      return created(add({ content, listId: input.listId, name: input.name }))
    }),
    route('GET', one(), ({ params }) => find(params[0])),
    route('PATCH', one(), ({ body, params }) => {
      const patch = parse(NewsletterCampaignUpdateSchema, body, 'Campaign update')
      const campaign = find(params[0])
      // The name and the follow-up agent may change at any time; the rest only while it is a draft.
      const { agentId, name, senderConnectionId, ...draftOnly } = patch
      if (campaign.status !== 'draft' && (Object.keys(draftOnly).length > 0 || senderConnectionId !== undefined)) {
        throw new Refusal(409, 'NEWSLETTER_NOT_DRAFT')
      }
      if (draftOnly.listId && !state.lists.some((list) => list.id === draftOnly.listId)) {
        throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      }
      const sender = senderConnectionId ? state.senders.find((row) => row.connectionId === senderConnectionId) : null
      if (senderConnectionId && !sender) throw new Refusal(409, 'NEWSLETTER_SENDER_UNAVAILABLE')
      // Who it goes to is worked out again for another list.
      if (draftOnly.listId !== undefined) state.audiences.delete(campaign.id)
      return put({
        ...campaign, ...draftOnly, ...(agentId === undefined ? {} : { agentId }),
        ...(name === undefined ? {} : { name }),
        ...(senderConnectionId === undefined ? {} : { sender: sender ?? null }), updatedAt: NOW_ISO,
      })
    }),
    route('DELETE', one(), ({ body, params }) => {
      parse(CommsContactListDeleteInputSchema, body, 'Campaign delete')
      const campaign = draft(params[0])
      state.campaigns = state.campaigns.filter((row) => row.id !== campaign.id)
      return deleted()
    }),
    route('PUT', one('/content'), ({ body, params }) => {
      const input = parse(NewsletterContentWriteSchema, body, 'Email write')
      const campaign = draft(params[0])
      if (scenario.has('conflict') || input.baseRevision !== campaign.contentRevision) {
        throw new Refusal(409, 'NEWSLETTER_CONTENT_CONFLICT', { contentRevision: campaign.contentRevision })
      }
      const written = put({
        ...campaign, content: input.content, contentRevision: campaign.contentRevision + 1,
        hasContent: input.content.content.length > 0, updatedAt: NOW_ISO,
      })
      return { contentRevision: written.contentRevision }
    }),
    route('POST', one('/duplicate'), ({ body, params }) => {
      const input = parse(NewsletterDuplicateSchema, body, 'Duplicate')
      const source = find(params[0])
      return created(add({
        content: structuredClone(source.content), fromName: source.fromName, listId: source.listId, name: input.name,
        previewText: source.previewText, sender: source.sender, subject: source.subject,
      }))
    }),
    route('POST', one('/audience'), ({ body, params }) => {
      const input = parse(NewsletterAudienceRequestSchema, body, 'Audience request')
      // The people are read from the CRM as the person sending; `crm-down` is a CRM that does not answer.
      if (scenario.has('crm-down')) throw new Refusal(503, 'CRM_UNAVAILABLE')
      const audience = readAudience(state, draft(params[0]), input.restart === true, scenario.has('reading'))
      if (!audience) throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      return audience
    }),
    route('POST', one('/send'), ({ body, params }) => {
      const input = parse(NewsletterSendSchema, body, 'Send')
      const { audience, campaign, sendContext } = admit(params[0], input.language)
      return put({
        ...campaign, counts: freshCounts(audience.recipients, Math.min(SENT_SO_FAR, audience.recipients)), sendContext,
        sentAt: NOW_ISO, status: 'sending', updatedAt: NOW_ISO,
      })
    }),
    route('POST', one('/schedule'), ({ body, params }) => {
      const input = parse(NewsletterScheduleSchema, body, 'Schedule')
      if (new Date(input.at).getTime() <= NOW) throw new Refusal(409, 'NEWSLETTER_SCHEDULE_IN_PAST')
      const { audience, campaign, sendContext } = admit(params[0], input.language)
      return put({
        ...campaign, counts: freshCounts(audience.recipients), scheduledFor: input.at, sendContext, status: 'scheduled',
        updatedAt: NOW_ISO,
      })
    }),
    route('POST', one('/unschedule'), ({ body, params }) => {
      if (JSON.stringify(body) !== '{}') throw new Refusal(400, 'VALIDATION_ERROR')
      const campaign = find(params[0])
      if (campaign.status !== 'scheduled') throw new Refusal(409, 'NEWSLETTER_NOT_SCHEDULED')
      // The audience goes with the schedule: whoever sends it next is read for afresh.
      state.audiences.delete(campaign.id)
      return put({ ...campaign, counts: null, scheduledFor: null, sendContext: null, status: 'draft', updatedAt: NOW_ISO })
    }),
    route('POST', one('/test'), ({ body, params }) => {
      parse(NewsletterTestSchema, body, 'Test send')
      const campaign = find(params[0])
      // A test goes to the person asking, so it needs everything but a list.
      const missing = newsletterMissingSteps(campaign).filter((step) => step !== 'recipients')
      if (missing.length > 0) throw new Refusal(409, 'NEWSLETTER_NOT_READY', { missing })
      picturesThere(campaign)
      return { sentTo: 'ondrej@acmecoffee.cz' }
    }),
    route('POST', one('/resend'), ({ body, params }) => {
      const input = parse(NewsletterResendSchema, body, 'Resend')
      const source = find(params[0])
      if (source.status !== 'sent') throw new Refusal(409, 'NEWSLETTER_NOT_SENT')
      if (!state.lists.some((list) => list.id === source.listId)) throw new Refusal(404, 'NEWSLETTER_LIST_NOT_FOUND')
      return created(add({
        content: structuredClone(source.content), fromName: source.fromName, listId: source.listId,
        name: `${source.name} (resend)`, previewText: source.previewText,
        resend: { newPeople: input.newPeople, of: source.id, unopened: input.unopened }, sender: source.sender,
        subject: input.subject,
      }))
    }),
    route('GET', one('/report'), ({ params }) => {
      const campaign = find(params[0])
      if (campaign.status === 'sent') return reportFor(campaign, state.lists.find((list) => list.id === campaign.listId) ?? null)
      // Nothing has come back from a campaign that has not gone out: its report is zeros, not a refusal.
      return {
        clicksTotal: 0, firstDay: Array.from({ length: 24 }, (_, hour) => ({ clicks: 0, hour, opens: 0 })),
        followUpConversation: null, links: [],
        opensTotal: 0, resendAudience: { newPeople: 0, unopened: 0 }, skipped: emptyNewsletterSkipped(),
        unsubscribeReasons: {},
      }
    }),
    route('GET', one('/recipients'), ({ params, query }) => {
      const input = parse(NewsletterRecipientQuerySchema, Object.fromEntries(query), 'Recipients query')
      return recipientPage(recipientsOf(state, find(params[0])), input)
    }),
  ]
}
