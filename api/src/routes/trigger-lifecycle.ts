import { routeParams } from '../lib/request-input.js'
import { isAdminActor } from '@nessie/schemas'
import { announceConversationPlaces, triggerConversationPlace } from '@nessie/team-admin/agent-source-conversation'

import type { FastifyInstance } from 'fastify'

import { AgentTriggerRecordSchema, ReauthorizeAgentTriggerBodySchema } from '../contracts/triggers.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { withoutManualStarts } from '../services/manual-start-visibility.js'
import { publishTicketTriggerChange } from '../services/ticket-trigger-realtime.js'
import {
  pauseAgentTrigger,
  reauthorizeAgentTrigger,
  resumeAgentTrigger,
  TriggerResumeError,
} from '../services/triggers.js'
import { mapTriggerRecord } from '../services/trigger-shared.js'
import { triggerOperationScope, triggerOperationWhere } from '../services/trigger-operation-scope.js'
import type { RouteDeps } from './types.js'
import { registerTriggerPersonalAuthorizationRoutes } from './trigger-personal-authorization.js'

/**
 * Changing whether a trigger runs: reauthorize, pause, resume.
 *
 * Split from `./triggers.ts` (trigger CRUD, firing, history) to keep each file
 * under the 500-line cap (AGENTS.md), along the seam these three share — they
 * all move a schedule between running and not-running states, and none of them
 * changes what it does. Registration order is preserved by the caller.
 *
 * Each announces the agent-DM conversation the trigger reports into once it
 * has committed, since that list shows whether its source runs
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors, "Realtime").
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
  /** None of the three moves a trigger, so its one place is announced after the change. */
  const announcePlace = async (triggerId: string) =>
    announceConversationPlaces(deps.realtimeHub, [await triggerConversationPlace(prisma, triggerId)])
  const admit = async (actor: Parameters<typeof isTriggerAccessibleToActor>[0], triggerId: string) => {
    const scope = triggerOperationScope(actor, triggerId)
    const revision = await prisma.agentTrigger.findFirst({ where: triggerOperationWhere(scope, withoutManualStarts) })
    return revision && await isTriggerAccessibleToActor(actor, mapTriggerRecord(revision)) ? { scope, revision } : null
  }

  // Recovery doorway for a schedule whose captured identity stopped verifying.
  // Deliberately explicit rather than an automatic re-stamp on login: signing in
  // proves the same person is here, not that they intend a dormant automation to
  // start running again — and the epoch may have rotated because access was
  // withdrawn.
  app.post('/api/v1/workflows/triggers/:triggerId/reauthorize', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    const operation = await admit(actorContext, triggerId)
    if (!operation) {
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
      operation,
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

    await publishTicketTriggerChange(deps, operation.scope.organizationId, result.trigger)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    await announcePlace(triggerId)
    return createApiResponse(AgentTriggerRecordSchema.parse(result.trigger))
  })

  app.post('/api/v1/workflows/triggers/:triggerId/pause', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    const operation = await admit(actorContext, triggerId)
    if (!operation) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const updated = await pauseAgentTrigger(prisma, operation.scope, {
      requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId,
    }, operation.revision)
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

    await publishTicketTriggerChange(deps, operation.scope.organizationId, updated)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    await announcePlace(triggerId)
    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })

  app.post('/api/v1/workflows/triggers/:triggerId/resume', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    const operation = await admit(actorContext, triggerId)
    if (!operation) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    let updated
    try {
      const uoaIdentity = actorContext.actionContext.uoaIdentity
      updated = await resumeAgentTrigger(prisma, operation.scope, actorContext.actor.actorType === 'user'
        ? { userId: actorContext.actor.actorId, ...(uoaIdentity ? { uoaIdentity } : {}) }
        : null, actorContext, { revision: operation.revision, humanAuthority: deps.humanAuthority })
    } catch (error) {
      if (error instanceof TriggerResumeError) {
        const visible = await prisma.agentTrigger.findFirst({
          where: triggerOperationWhere(operation.scope, withoutManualStarts), select: { id: true },
        })
        if (visible) sendApiError(reply, error.statusCode, error.code, error.message)
        else sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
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

    await publishTicketTriggerChange(deps, operation.scope.organizationId, updated)
      .catch((err) => request.log.warn({ err }, 'Could not refresh ticket rule views'))
    await announcePlace(triggerId)
    return createApiResponse(AgentTriggerRecordSchema.parse(updated))
  })
}
