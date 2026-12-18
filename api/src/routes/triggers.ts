import { isUntrustedInput, readArrivalWatch } from '@nessie/schemas'
import { routeParams } from '../lib/request-input.js'
import { registerWeeklyProjection } from './trigger-weekly-projection.js'
import { registerTriggerReadRoutes } from './trigger-reads.js'
import { registerTriggerIndexRoutes } from './trigger-index.js'
import { registerEmailTriggerSetupRoutes } from './trigger-email-setup.js'
import { registerEmailTriggerReplyRoutes } from './trigger-email-replies.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentTriggerMachineAccessEffectSchema } from '@nessie/schemas'

import {
  AgentTriggerDeliveryRecordSchema,
  AgentTriggerRecordSchema,
  CreateAgentTriggerBodySchema,
  FireAgentTriggerBodySchema,
  IssuedWebhookSecretSchema,
  UpdateAgentTriggerBodySchema,
} from '../contracts/triggers.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  admitAgentTriggerChange,
  admitAgentTriggerCreate,
  AgentTriggerWriteError,
  createAgentTriggerAsPerson,
  deleteAgentTriggerAsPerson,
  updateAgentTriggerAsPerson,
} from '../services/agent-trigger-writes.js'
import { emitAuditEvent } from '../services/audit.js'
import { withoutManualStarts } from '../services/manual-start-visibility.js'
import { checkPolicy } from '../services/policy.js'
import { dispatchAgentTrigger } from '../services/triggers.js'
import { issueWebhookSecret, mapTriggerRecord } from '../services/trigger-shared.js'
import { triggerOperationScope, triggerOperationWhere } from '../services/trigger-operation-scope.js'
import { triggerDeliveryHistoryWhere } from '../services/trigger-history.js'
import { registerTriggerIntakeRoutes } from './trigger-intake.js'
import { registerTriggerLifecycleRoutes } from './trigger-lifecycle.js'
import { publishTicketTriggerChange } from '../services/ticket-trigger-realtime.js'
import type { RouteDeps } from './types.js'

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

export const registerTriggerRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerWeeklyProjection(app, deps)
  registerTriggerIndexRoutes(app, deps)
  registerEmailTriggerSetupRoutes(app, deps)
  registerEmailTriggerReplyRoutes(app, deps)
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor,
    parseHeaderValue,
  } = deps

  registerTriggerReadRoutes(app, deps)

  // The writes are the person's own functions (`agent-trigger-writes.ts`), which
  // the MCP trigger tools call too; each refusal carries this route's answer.
  const sendWriteRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (!(error instanceof AgentTriggerWriteError)) return false
    sendApiError(reply, error.status, error.code, error.message, error.field, error.details)
    return true
  }

  app.post('/api/v1/workflows/agents/:agentId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    try {
      const holder = await admitAgentTriggerCreate(deps, actorContext, agentId)
      const body = parseInput(CreateAgentTriggerBodySchema, request.body, reply)
      if (!body) {
        return reply
      }
      const trigger = await createAgentTriggerAsPerson(deps, actorContext, agentId, holder, body)
      return reply.code(201).send(createApiResponse(AgentTriggerRecordSchema.parse(trigger)))
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  app.put('/api/v1/workflows/triggers/:triggerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    try {
      const admitted = await admitAgentTriggerChange(deps, actorContext, triggerId)
      const body = parseInput(UpdateAgentTriggerBodySchema, request.body, reply)
      if (!body) {
        return reply
      }
      const updated = await updateAgentTriggerAsPerson(deps, actorContext, admitted, body, 'session')
      await publishTicketTriggerChange(deps, admitted.scope.organizationId, updated)
        .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
      // What the save did to a ticket trigger's standing machine access, beside
      // the trigger, so the editor can say it paused access rather than let it
      // happen silently. Absent when it did nothing.
      return createApiResponse({
        ...AgentTriggerRecordSchema.parse(updated),
        ...(updated.machineAccess
          ? { machineAccess: AgentTriggerMachineAccessEffectSchema.parse(updated.machineAccess) }
          : {}),
      })
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/workflows/triggers/:triggerId/webhook-secret', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { triggerId } = routeParams(request.params, 'triggerId')
    try {
      const admitted = await admitAgentTriggerChange(deps, actorContext, triggerId)
      const issued = await issueWebhookSecret(prisma, admitted.scope)
      if (issued.kind === 'missing') {
        sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
        return reply
      }
      if (issued.kind === 'unavailable') {
        sendApiError(reply, 409, 'WEBHOOK_SECRET_UNAVAILABLE', 'This webhook does not use a secret.')
        return reply
      }
      if (issued.kind === 'conflict') {
        sendApiError(reply, 409, 'WEBHOOK_SECRET_CONFLICT', 'The trigger changed. Try again.')
        return reply
      }
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'trigger.webhook_secret_issued',
        resourceType: 'agent_trigger',
        resourceId: triggerId,
        outcome: 'success',
        metadata: { replaced: issued.replaced },
      })
      return createApiResponse(IssuedWebhookSecretSchema.parse({ secret: issued.secret }))
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  app.delete('/api/v1/workflows/triggers/:triggerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    try {
      const { scope, trigger } = await admitAgentTriggerChange(deps, actorContext, triggerId)
      await deleteAgentTriggerAsPerson(deps, actorContext, scope)
      await publishTicketTriggerChange(deps, scope.organizationId, trigger)
        .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
      return reply.code(204).send()
    } catch (error) {
      if (sendWriteRefusal(reply, error)) return reply
      throw error
    }
  })

  app.post('/api/v1/workflows/triggers/:triggerId/fire', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    const scope = triggerOperationScope(actorContext, triggerId)
    const revision = await prisma.agentTrigger.findFirst({ where: triggerOperationWhere(scope, withoutManualStarts) })
    if (!revision) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    const trigger = mapTriggerRecord(revision)

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerTargetWritableByActor(actorContext, trigger))) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Trigger target is not writable by this actor')
      return reply
    }

    if (isUntrustedInput(trigger.config)) {
      sendApiError(reply, 409, 'TRIGGER_UNAVAILABLE', 'Send a signed or key-authenticated webhook to test this source.')
      return reply
    }
    if (trigger.config.managedMailSource) {
      sendApiError(reply, 409, 'TRIGGER_UNAVAILABLE', 'This trigger fires on its mailbox or Clients channel.')
      return reply
    }
    if (readArrivalWatch(trigger.config)) {
      sendApiError(reply, 409, 'TRIGGER_UNAVAILABLE', 'A watch wakes its assistant when what it watches for arrives.')
      return reply
    }
    if (trigger.type === 'webhook' && trigger.config.repositorySource) {
      sendApiError(reply, 400, 'REPOSITORY_WEBHOOK_NOT_FIREABLE', 'Test the sender in the repository.')
      return reply
    }
    if (trigger.type === 'webhook' && trigger.config.sentry) {
      sendApiError(reply, 400, 'SENTRY_WEBHOOK_NOT_FIREABLE', 'Send a test webhook from the Sentry internal integration.')
      return reply
    }
    const body = parseInput(FireAgentTriggerBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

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
      operation: { scope, revision },
      payload: body.payload,
      prompt: body.prompt,
      source: 'manual',
      triggerId,
    })

    if (dispatched.kind === 'rejected') {
      if (dispatched.reason === 'trigger_not_found') {
        sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
        return reply
      }
      if (dispatched.reason === 'manual_dispatch_failed') {
        sendApiError(reply, 409, 'TRIGGER_FIRE_FAILED', 'This attempt could not be reused. Press Run again to start a new attempt.')
        return reply
      }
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

    if (dispatched.existing && !await prisma.agentTriggerDelivery.findFirst({
      where: { id: dispatched.delivery.id, ...triggerDeliveryHistoryWhere({ ...scope,
        viewerUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null }) },
      select: { id: true },
    })) {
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

  // Inbound intake (public webhook + authenticated event publish) is split into
  // its own module to keep this file under the 500-line cap. Registered last to
  // preserve the original route ordering.
  registerTriggerLifecycleRoutes(app, deps)
  registerTriggerIntakeRoutes(app, deps)
}
