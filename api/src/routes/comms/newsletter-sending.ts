import {
  NewsletterAudienceRequestSchema,
  NewsletterAudienceSchema,
  NewsletterCampaignReportSchema,
  NewsletterCampaignSchema,
  NewsletterRecipientPageSchema,
  NewsletterRecipientQuerySchema,
  NewsletterResendSchema,
  NewsletterScheduleSchema,
  NewsletterSendSchema,
  NewsletterTestResultSchema,
  NewsletterTestSchema,
} from '@nessie/schemas'
import { listNewsletterRecipients, readNewsletterReport } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { listVisibleCustomerAuthorities } from '../../services/comms/customer-authority-access.js'
import { resolveNewsletterAudience } from '../../services/comms/newsletter/audience.js'
import {
  admitCampaign,
  resendCampaign,
  sendTest,
  unscheduleCampaign,
} from '../../services/comms/newsletter/service.js'
import type { RouteDeps } from '../types.js'
import { NEWSLETTER_ROOT, NewsletterIdParams, type NewsletterRouteContext } from './newsletter-context.js'

/**
 * A campaign on its way out and what came back
 * (docs/standards/newsletter.md → "Sending"): who it goes to, worked out a
 * slice a request as the person asking; the send, the schedule and its undo;
 * a test to the person's own address; a resend; and the report and
 * recipients of what was sent.
 */
export const registerCommsNewsletterSendingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const { prisma } = deps
  const campaign = `${NEWSLETTER_ROOT}/campaigns/:id`

  app.post(`${campaign}/audience`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterAudienceRequestSchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterAudienceSchema.parse(await resolveNewsletterAudience({
        contacts: context.contacts,
        ...(context.options.audienceLimits ? { limits: context.options.audienceLimits } : {}),
      }, actor, scope, params.id, body.restart === true)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/send`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterSendSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterCampaignSchema.parse(await admitCampaign(context.sending, actor, scope, {
        apiOrigin: context.apiOrigin(request), campaignId: params.id, language: body.language, scheduleAt: null,
      })))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/schedule`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterScheduleSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterCampaignSchema.parse(await admitCampaign(context.sending, actor, scope, {
        apiOrigin: context.apiOrigin(request),
        campaignId: params.id,
        language: body.language,
        scheduleAt: new Date(body.at),
      })))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/unschedule`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(NewsletterCampaignSchema.parse(
        await unscheduleCampaign(prisma, actor, scope, params.id),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/test`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterTestSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterTestResultSchema.parse(await sendTest(context.sending, actor, scope, {
        adminOrigin: context.adminOrigin(),
        apiOrigin: context.apiOrigin(request),
        campaignId: params.id,
        language: body.language,
      })))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/resend`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterResendSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      const resend = await resendCampaign(prisma, actor, scope, params.id, body)
      return reply.code(201).send(createApiResponse(NewsletterCampaignSchema.parse(resend)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${campaign}/report`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      // Who joined since is counted under the CRM the team's lists are read with now.
      const authority = (await listVisibleCustomerAuthorities(prisma, actor)).find((row) => row.teamId === scope.teamId)
      return createApiResponse(NewsletterCampaignReportSchema.parse(
        await readNewsletterReport(prisma, scope, params.id, authority?.id ?? null),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${campaign}/recipients`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const query = params && parseInput(NewsletterRecipientQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await context.scopeFor(actor, reply)
    if (!actor || !params || !query || !scope) return reply
    try {
      return createApiResponse(NewsletterRecipientPageSchema.parse(
        await listNewsletterRecipients(prisma, scope, params.id, query),
      ))
    } catch (error) { return context.fail(reply, error) }
  })
}
