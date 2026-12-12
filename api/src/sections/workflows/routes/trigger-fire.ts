import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import {
  AgentTriggerDeliveryRecordSchema,
  AgentTriggerRecordSchema,
  FireAgentTriggerBodySchema,
} from '../contracts/triggers.js'
import type { WorkflowsSectionDeps } from '../deps.js'
import { checkPolicy } from '../services/policy.js'
import { dispatchAgentTrigger, getAgentTrigger } from '../services/triggers.js'

export type TriggerFireRouteDeps = Pick<
  WorkflowsSectionDeps,
  | 'isTriggerAccessibleToActor'
  | 'isTriggerTargetWritableByActor'
  | 'parseHeaderValue'
  | 'prisma'
  | 'requireActorContext'
  | 'requireUserActor'
>

const TriggerIdParamsSchema = z.object({ triggerId: NonEmptyStringSchema })

/**
 * The triggers a person cannot fire by hand, and what the refusal says: each
 * wakes its agent from something that happened, in a thread of its own.
 */
const NOT_FIREABLE: Readonly<Partial<Record<string, { code: string; message: string }>>> = {
  ticket_trigger_not_fireable: {
    code: 'TICKET_TRIGGER_NOT_FIREABLE',
    message: 'A ticket trigger starts work when a person who can edit the board moves a ticket into one of its '
      + 'start-work columns; it cannot be fired by hand.',
  },
  document_trigger_not_fireable: {
    code: 'DOCUMENT_TRIGGER_NOT_FIREABLE',
    message: 'A document trigger wakes its agent when a watched document is saved; it cannot be fired by hand.',
  },
  internal_event_trigger_not_fireable: {
    code: 'INTERNAL_EVENT_TRIGGER_NOT_FIREABLE',
    message: 'This trigger runs when its event happens; it cannot be fired by hand.',
  },
}

/**
 * Manual trigger execution (`POST /triggers/:triggerId/fire`). Split from
 * `./triggers.ts` along the execution boundary to keep every file under the
 * 500-line cap while preserving exact registration order.
 */
export const registerTriggerFireRoute = (
  app: FastifyInstance,
  deps: TriggerFireRouteDeps,
): void => {
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor,
    parseHeaderValue,
  } = deps

  app.post('/triggers/:triggerId/fire', async (request, reply) => {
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

    if (!(await isTriggerTargetWritableByActor(actorContext, trigger))) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Trigger target is not writable by this actor')
      return reply
    }

    const parsedBody = parseRequest({ body: FireAgentTriggerBodySchema }, request, reply)
    if (!parsedBody) {
      return reply
    }
    const { body } = parsedBody

    const dedupeKey =
      body.dedupeKey?.trim() || parseHeaderValue(request.headers['idempotency-key'])
    if (!dedupeKey) {
      sendApiError(
        reply,
        400,
        'IDEMPOTENCY_KEY_REQUIRED',
        'Manual trigger fire requires a dedupe key or Idempotency-Key header',
      )
      return reply
    }

    if (trigger.agentId) {
      const invokeDecision = await checkPolicy(prisma, actorContext, 'agent', 'invoke', {
        agentId: trigger.agentId,
      })
      if (!invokeDecision.allowed) {
        sendApiError(
          reply,
          403,
          'POLICY_DENIED',
          `Trigger fire denied: ${invokeDecision.reasonCode}`,
        )
        return reply
      }
    }

    const dispatched = await dispatchAgentTrigger(prisma, {
      actorContext,
      dedupeKey,
      payload: body.payload,
      prompt: body.prompt,
      source: 'manual',
      triggerId,
    })

    if (dispatched.kind === 'rejected') {
      const notFireable = NOT_FIREABLE[dispatched.reason]
      if (notFireable) {
        sendApiError(reply, 409, notFireable.code, notFireable.message)
        return reply
      }
      if (dispatched.reason === 'agent_not_bound') {
        sendApiError(reply, 409, 'AGENT_NOT_BOUND', 'Agent must be bound to a channel before firing')
        return reply
      }
      if (dispatched.reason === 'workflow_installation_not_ready') {
        sendApiError(
          reply,
          409,
          'WORKFLOW_INSTALLATION_NOT_READY',
          'Workflow installation is not active',
        )
        return reply
      }

      sendApiError(reply, 409, 'TRIGGER_UNAVAILABLE', 'Trigger is not available for execution')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.fired',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
      metadata: { existing: dispatched.existing, runId: dispatched.runId, source: 'manual' },
    })

    return reply.code(202).send(
      createApiResponse({
        delivery: AgentTriggerDeliveryRecordSchema.parse(dispatched.delivery),
        existing: dispatched.existing,
        runId: dispatched.runId,
        trigger: AgentTriggerRecordSchema.parse(dispatched.trigger),
        workflowRunId: dispatched.workflowRunId,
      }),
    )
  })
}
