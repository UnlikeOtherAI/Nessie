import {
  OutreachBatchCancelSchema,
  OutreachBatchResumeSchema,
  OutreachBatchReviewResultSchema,
  OutreachBatchReviewSchema,
  OutreachBatchSchema,
  OutreachBatchSendSchema,
} from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput } from '../../lib/api.js'
import { cancelBatch, resumeBatch, reviewBatch, sendBatch } from '../../services/comms/outreach/batches.js'
import { OUTREACH_ROOT, OutreachIdParams, type OutreachRouteContext } from './outreach-context.js'

/**
 * A batch on its way out (docs/standards/outreach.md → "Send"): Review works
 * out the audience as the person asking, a slice a call, then renders and
 * prices it; Send admits what that person reviewed; Cancel stops it, and
 * Resume carries a paused batch on as the person pressing.
 */
export const registerCommsOutreachSendingRoutes = (app: FastifyInstance, context: OutreachRouteContext): void => {
  const batch = `${OUTREACH_ROOT}/batches/:id`

  app.post(`${batch}/review`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachBatchReviewSchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutreachBatchReviewResultSchema.parse(await reviewBatch(context.services, actor,
        scope, params.id, { restart: body.restart === true })))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${batch}/send`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply)
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachBatchSendSchema, request.body, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutreachBatchSchema.parse(await sendBatch(context.services, actor, scope, params.id,
        body.expectedRevision)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${batch}/cancel`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachBatchCancelSchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutreachBatchSchema.parse(await cancelBatch(context.services, actor, scope,
        params.id)))
    } catch (error) { return context.fail(reply, error) }
  })

  app.post(`${batch}/resume`, async (request, reply) => {
    const actor = context.mutatorFor(request, reply, { emptyBody: true })
    const params = actor && parseInput(OutreachIdParams, request.params, reply, 'params')
    const body = params && parseInput(OutreachBatchResumeSchema, request.body ?? {}, reply)
    const scope = actor && body && await context.scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutreachBatchSchema.parse(await resumeBatch(context.services, actor, scope,
        params.id)))
    } catch (error) { return context.fail(reply, error) }
  })
}
