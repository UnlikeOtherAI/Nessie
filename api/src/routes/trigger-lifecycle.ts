import { isAdminActor } from '@nessie/schemas'

import type { FastifyInstance } from 'fastify'

import { AgentTriggerRecordSchema, ReauthorizeAgentTriggerBodySchema } from '../contracts/triggers.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { publishTicketTriggerChange } from '../services/ticket-trigger-realtime.js'
import {
  getAgentTrigger,
  pauseAgentTrigger,
  reauthorizeAgentTrigger,
  resumeAgentTrigger,
  TriggerResumeError,
} from '../services/triggers.js'
import type { RouteDeps } from './types.js'
import { registerTriggerPersonalAuthorizationRoutes } from './trigger-personal-authorization.js'

/**
 * Changing whether a trigger runs: reauthorize, pause, resume.
 *
 * Split from `./triggers.ts` (trigger CRUD, firing, history) to keep each file
 * under the 500-line cap (AGENTS.md), along the seam these three share — they
 * all move a schedule between running and not-running states, and none of them
 * changes what it does. Registration order is preserved by the caller.
 */
export const registerTriggerLifecycleRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  registerTriggerPersonalAuthorizationRoutes(app, deps)
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    requireUserActor,
    isTriggerAccessibleToActor,
  } = deps

  // Recovery doorway for a schedule whose captured identity stopped verifying.
  // Deliberately explicit rather than an automatic re-stamp on login: signing in
  // proves the same person is here, not that they intend a dormant automation to
  // start running again — and the epoch may have rotated because access was
  // withdrawn.
  app.post('/api/triggers/:triggerId/reauthorize', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const { triggerId } = request.params as { triggerId: string }
    const scope = {
      organizationId: actorContext.tenant.organizationId,
      triggerId,
    }
    const trigger = await getAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const body = parseInput(ReauthorizeAgentTriggerBodySchema, request.body ?? {}, reply)
    if (!body) {
      return reply
    }

    const result = await reauthorizeAgentTrigger(prisma, {
      actorContext,
      isOrganizationAdmin: isAdminActor(actorContext),
      ...(body.takeOver === undefined ? {} : { takeOver: body.takeOver }),
      triggerId,
    })
    if (result.kind === 'error') {
      sendApiError(reply, result.status, result.code, result.message)
      return reply
    }

    // Re-stamping the identity a dormant schedule authenticates as is exactly
    // the kind of privileged change the audit trail exists for.
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.reauthorized',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
      ...(body.takeOver === undefined ? {} : { metadata: { takeOver: body.takeOver } }),
    })

    await publishTicketTriggerChange(deps, scope.organizationId, result.trigger)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    return createApiResponse(AgentTriggerRecordSchema.parse(result.trigger))
  })

  app.post('/api/triggers/:triggerId/pause', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { triggerId } = request.params as { triggerId: string }
    const scope = {
      organizationId: actorContext.tenant.organizationId,
      triggerId,
    }
    const trigger = await getAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const updated = await pauseAgentTrigger(prisma, scope, {
      requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId,
    })
    if (!updated) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.paused',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
    })

    await publishTicketTriggerChange(deps, scope.organizationId, updated)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })

  app.post('/api/triggers/:triggerId/resume', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { triggerId } = request.params as { triggerId: string }
    const scope = {
      organizationId: actorContext.tenant.organizationId,
      triggerId,
    }
    const trigger = await getAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    let updated
    try {
      const uoaIdentity = actorContext.actionContext.uoaIdentity
      updated = await resumeAgentTrigger(prisma, scope, actorContext.actor.actorType === 'user'
        ? { userId: actorContext.actor.actorId, ...(uoaIdentity ? { uoaIdentity } : {}) }
        : null, actorContext, deps.humanAuthority)
    } catch (error) {
      if (error instanceof TriggerResumeError) {
        sendApiError(reply, error.statusCode, error.code, error.message)
        return reply
      }
      throw error
    }
    if (!updated) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.resumed',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
      // A resume can leave a schedule paused when its `config.until` is past:
      // there is nothing to arm. Record what actually happened, not the intent.
      metadata: { status: updated.status },
    })

    await publishTicketTriggerChange(deps, scope.organizationId, updated)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })
}
