import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseInput, parseRequest, sendApiError } from '../../../platform/http.js'
import { AgentTriggerRecordSchema, ReauthorizeAgentTriggerBodySchema } from '../contracts/triggers.js'
import type { WorkflowsSectionDeps } from '../deps.js'
import {
  getAgentTrigger,
  pauseAgentTrigger,
  reauthorizeAgentTrigger,
  resumeAgentTrigger,
  TriggerResumeError,
} from '../services/triggers.js'

export type TriggerLifecycleRoutesDeps = Pick<
  WorkflowsSectionDeps,
  | 'isTriggerAccessibleToActor'
  | 'prisma'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireUserActor'
>

const TriggerIdParamsSchema = z.object({ triggerId: NonEmptyStringSchema })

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
  deps: TriggerLifecycleRoutesDeps,
): void => {
  const {
    prisma,
    requireActorContext,
    requireOwner,
    requireUserActor,
    isTriggerAccessibleToActor,
  } = deps

  // Recovery doorway for a schedule whose captured identity stopped verifying.
  // Deliberately explicit rather than an automatic re-stamp on login: signing in
  // proves the same person is here, not that they intend a dormant automation to
  // start running again — and the epoch may have rotated because access was
  // withdrawn.
  app.post('/triggers/:triggerId/reauthorize', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const parsedParams = parseRequest({ params: TriggerIdParamsSchema }, request, reply)
    if (!parsedParams) {
      return reply
    }
    const { triggerId } = parsedParams.params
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
      isOwner: actorContext.actor.roles?.includes('owner') ?? false,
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

    return createApiResponse(AgentTriggerRecordSchema.parse(result.trigger))
  })

  app.post('/triggers/:triggerId/pause', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsedParams = parseRequest({ params: TriggerIdParamsSchema }, request, reply)
    if (!parsedParams) {
      return reply
    }
    const { triggerId } = parsedParams.params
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

    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })

  app.post('/triggers/:triggerId/resume', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsedParams = parseRequest({ params: TriggerIdParamsSchema }, request, reply)
    if (!parsedParams) {
      return reply
    }
    const { triggerId } = parsedParams.params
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
        : null)
    } catch (error) {
      if (error instanceof TriggerResumeError) {
        sendApiError(reply, 409, error.code, error.message)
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

    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })
}
