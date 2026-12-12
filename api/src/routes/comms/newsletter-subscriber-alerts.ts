import { NewsletterSubscriberAlertPreferenceUpdateSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import {
  listSubscriberAlertAgents,
  readSubscriberAlertPreference,
  updateSubscriberAlertPreference,
} from '../../services/comms/newsletter/subscriber-alerts.js'
import type { RouteDeps } from '../types.js'
import { NEWSLETTER_ROOT, type NewsletterRouteContext } from './newsletter-context.js'

/** A member changes only their own alerts in the selected Clients team. */
export const registerNewsletterSubscriberAlertRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  context: NewsletterRouteContext,
): void => {
  const path = `${NEWSLETTER_ROOT}/subscriber-alerts`
  app.get(path, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!scope) return reply
    return createApiResponse(await readSubscriberAlertPreference(deps.prisma, scope))
  })

  app.get(`${path}/agents`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!scope) return reply
    return createApiResponse(await listSubscriberAlertAgents(deps.prisma, scope))
  })

  app.patch(path, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(NewsletterSubscriberAlertPreferenceUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      return createApiResponse(await updateSubscriberAlertPreference(deps.prisma, actor, scope, body))
    } catch (error) { return context.fail(reply, error) }
  })
}
