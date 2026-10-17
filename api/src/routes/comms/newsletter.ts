import {
  NewsletterCampaignCreateSchema,
  NewsletterCampaignSchema,
  NewsletterCampaignUpdateSchema,
  NewsletterCampaignsResponseSchema,
  NewsletterContentWriteResultSchema,
  NewsletterContentWriteSchema,
  NewsletterDuplicateSchema,
} from '@nessie/schemas'
import { listNewsletterCampaigns, readNewsletterCampaign, writeNewsletterContent } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import {
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  updateCampaign,
} from '../../services/comms/newsletter/service.js'
import type { RouteDeps } from '../types.js'
import { registerCommsContactFormRoutes } from './contact-forms.js'
import {
  createNewsletterRouteContext,
  NEWSLETTER_ROOT,
  NewsletterDeleteSchema,
  NewsletterIdParams,
  type NewsletterRouteOptions,
} from './newsletter-context.js'
import { registerCommsNewsletterSendingRoutes } from './newsletter-sending.js'
import { registerCommsNewsletterSettingsRoutes } from './newsletter-settings.js'
import { registerCommsNewsletterSignupRoutes } from './newsletter-signup.js'
import { registerNewsletterSubscriberAlertRoutes } from './newsletter-subscriber-alerts.js'

/**
 * Clients › Newsletter (docs/standards/newsletter.md). Every route answers
 * the team the caller has selected, while they are a live member of it; a
 * campaign, template or skip-list row of another team answers as a missing
 * one. Every change is a person's, from a permitted browser origin. The rules
 * themselves are the `@nessie/team-admin` functions these call, which an
 * agent's tools call too.
 */
export const registerCommsNewsletterRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: NewsletterRouteOptions = {},
): void => {
  const { prisma } = deps
  const context = createNewsletterRouteContext(deps, options)
  const campaign = `${NEWSLETTER_ROOT}/campaigns/:id`

  app.get(`${NEWSLETTER_ROOT}/campaigns`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    if (!actor) return reply
    // A person outside every Clients team has no campaigns, which is an empty answer, not a refusal.
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(NewsletterCampaignsResponseSchema.parse({
      campaigns: scope ? await listNewsletterCampaigns(prisma, scope) : [],
    }))
  })

  app.post(`${NEWSLETTER_ROOT}/campaigns`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterCampaignCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const created = await createCampaign(prisma, actor, scope, body)
      return reply.code(201).send(createApiResponse(NewsletterCampaignSchema.parse(created)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(campaign, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(NewsletterCampaignSchema.parse(await readNewsletterCampaign(prisma, scope, params.id)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.patch(campaign, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterCampaignUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterCampaignSchema.parse(
        await updateCampaign(prisma, actor, scope, params.id, body),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.put(`${campaign}/content`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterContentWriteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(NewsletterContentWriteResultSchema.parse(
        await writeNewsletterContent(prisma, scope, params.id, body),
      ))
    } catch (error) { return context.fail(reply, error) }
  })

  app.delete(campaign, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDeleteSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deleteCampaign(prisma, actor, scope, params.id)
      return reply.code(204).send()
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${campaign}/duplicate`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(NewsletterIdParams, request.params, reply, 'params')
    const body = params && parseInput(NewsletterDuplicateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      const copy = await duplicateCampaign(prisma, actor, scope, params.id, body.name)
      return reply.code(201).send(createApiResponse(NewsletterCampaignSchema.parse(copy)))
    } catch (error) { return context.fail(reply, error) }
  })

  registerCommsNewsletterSendingRoutes(app, deps, context)
  registerCommsNewsletterSettingsRoutes(app, deps, context)
  registerCommsNewsletterSignupRoutes(app, deps, context)
  registerNewsletterSubscriberAlertRoutes(app, deps, context)
  // Contact forms take the signup forms' scope, change gate and refusals.
  registerCommsContactFormRoutes(app, deps, context)
}
