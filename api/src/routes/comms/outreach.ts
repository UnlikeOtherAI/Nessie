import {
  OutreachBatchCreateSchema,
  OutreachBatchListQuerySchema,
  OutreachBatchPageSchema,
  OutreachBatchSchema,
  OutreachBatchUpdateSchema,
  OutreachRecipientPageSchema,
  OutreachRecipientQuerySchema,
  OutreachSettingsSchema,
  OutreachSettingsUpdateSchema,
} from '@nessie/schemas'
import {
  listOutreachBatches,
  loadOutreachBatch,
  outreachBatchView,
  readOutreachSettings,
  type CommsSmsRuntime,
} from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { createBatch, listBatchRecipients, updateBatch } from '../../services/comms/outreach/batches.js'
import { updateSettings } from '../../services/comms/outreach/templates.js'
import type { RouteDeps } from '../types.js'
import {
  createOutreachRouteContext,
  OUTREACH_ROOT,
  OutreachIdParams,
} from './outreach-context.js'
import { createOutreachServices, type OutreachServiceOptions } from '../../services/comms/outreach/create-services.js'
import { registerCommsOutreachSendingRoutes } from './outreach-sending.js'
import { registerCommsOutreachTemplateRoutes } from './outreach-templates.js'

/**
 * Clients › Outreach (docs/standards/outreach.md). Every route answers the
 * team the caller has selected, while they are a live member of it; a batch or
 * template of another team answers as a missing one. Every member reads;
 * every change is a person's, from a permitted browser origin, under the
 * access rule its service names. The rules themselves are the
 * `@nessie/team-admin` functions these call, which the agent tools and the
 * approval card call too.
 */
export const registerCommsOutreachRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  sms: CommsSmsRuntime | null,
  options: OutreachServiceOptions = {},
): void => {
  const { prisma } = deps
  const context = createOutreachRouteContext(deps,
    createOutreachServices(deps, { logger: app.log, sms }, options))
  const batch = `${OUTREACH_ROOT}/batches/:id`

  app.get(`${OUTREACH_ROOT}/batches`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const query = actor && parseInput(OutreachBatchListQuerySchema, request.query, reply, 'query')
    if (!actor || !query) return reply
    // A person outside every Clients team has no batches, which is an empty answer, not a refusal.
    const scope = await context.optionalScopeFor(actor)
    return createApiResponse(OutreachBatchPageSchema.parse(scope ? await listOutreachBatches(prisma, scope, query)
      : { meta: { hasMore: false, nextCursor: null, prevCursor: null }, rows: [] }))
  })

  app.post(`${OUTREACH_ROOT}/batches`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(OutreachBatchCreateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      const created = await createBatch(context.services, actor, scope, body)
      return reply.code(201).send(createApiResponse(OutreachBatchSchema.parse(created)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(batch, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const scope = actor && params && await context.scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(OutreachBatchSchema.parse(outreachBatchView(await loadOutreachBatch(prisma, scope,
        params.id))))
    } catch (error) { return context.fail(reply, error) }
  })

  app.patch(batch, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachBatchUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutreachBatchSchema.parse(await updateBatch(context.services, actor, scope,
        params.id, body)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${batch}/recipients`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const query = params && parseInput(OutreachRecipientQuerySchema, request.query, reply, 'query')
    const scope = actor && query && await context.scopeFor(actor, reply)
    if (!actor || !params || !query || !scope) return reply
    try {
      return createApiResponse(OutreachRecipientPageSchema.parse(await listBatchRecipients(prisma, scope,
        params.id, query)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.get(`${OUTREACH_ROOT}/settings`, async (request, reply) => {
    const actor = context.actorFor(request, reply)
    const scope = actor && await context.scopeFor(actor, reply)
    if (!actor || !scope) return reply
    return createApiResponse(OutreachSettingsSchema.parse(await readOutreachSettings(prisma, scope)))
  })

  app.patch(`${OUTREACH_ROOT}/settings`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const body = actor && parseInput(OutreachSettingsUpdateSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !body || !scope) return reply
    try {
      return createApiResponse(OutreachSettingsSchema.parse(await updateSettings(context.services, actor, scope,
        body)))
    } catch (error) { return context.fail(reply, error) }
  })

  registerCommsOutreachSendingRoutes(app, context)
  registerCommsOutreachTemplateRoutes(app, context)
}
