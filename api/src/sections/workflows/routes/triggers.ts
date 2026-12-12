import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentTriggerMachineAccessEffectSchema } from '@nessie/schemas'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import {
  AgentTriggerActivityRecordSchema,
  AgentTriggerDeliveryRecordSchema,
  AgentTriggerRecordSchema,
  CreateAgentTriggerBodySchema,
  UpdateAgentTriggerBodySchema,
} from '../contracts/triggers.js'
import type { WorkflowsSectionDeps } from '../deps.js'
import {
  createAgentTrigger,
  listAgentTriggerActivity,
  listAgentTriggerDeliveries,
  listOrganizationTriggers,
  listScheduledTriggers,
} from '../services/triggers.js'
import { registerTriggerFireRoute } from './trigger-fire.js'
import { registerTriggerIntakeRoutes } from './trigger-intake.js'
import { registerTriggerLifecycleRoutes } from './trigger-lifecycle.js'
import { createTriggerReader } from './trigger-readable.js'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import {
  captureScheduledLaunchOrigin,
  personalAssistantTriggerCreateRefusal,
  TriggerConfigRefusalError,
  unreleasedTriggerTypeRefusal,
} from '@nessie/team-admin'
import {
  deleteAgentTrigger as deleteSharedAgentTrigger,
  getAgentTrigger as getSharedAgentTrigger,
  listAgentTriggers as listSharedAgentTriggers,
  updateAgentTrigger as updateSharedAgentTrigger,
} from '@nessie/team-admin'

export type TriggerRoutesDeps = Pick<
  WorkflowsSectionDeps,
  | 'isJsonContentType'
  | 'isTriggerAccessibleToActor'
  | 'isTriggerTargetWritableByActor'
  | 'parseHeaderValue'
  | 'prisma'
  | 'readFirstHeader'
  | 'readWebhookApiKey'
  | 'requireActorContext'
  | 'requireOwner'
  | 'requireUserActor'
  | 'resolveAgentTriggerHolder'
>

const AgentIdParamsSchema = z.object({ agentId: NonEmptyStringSchema })
const TriggerIdParamsSchema = z.object({ triggerId: NonEmptyStringSchema })
const OptionalLimitQuerySchema = z.object({
  limit: z.string().optional(),
})

// Read once at startup, exactly like the runtime signer itself: whether this
// deployment signs Ledger calls is never a per-request or per-user decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/**
 * A typed trigger's field-level refusal, answered as a 400 that names the
 * first field and carries every refusal, instead of the generic sentence.
 */
const sendTriggerConfigRefusal = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof TriggerConfigRefusalError)) return false
  sendApiError(reply, 400, error.code, error.message, error.refusals[0]?.path, { refusals: error.refusals })
  return true
}

export const registerTriggerRoutes = (app: FastifyInstance, deps: TriggerRoutesDeps): void => {
  const {
    prisma,
    requireActorContext,
    requireOwner,
    requireUserActor,
    isTriggerAccessibleToActor,
    resolveAgentTriggerHolder,
  } = deps

  /** An owner, or a ticket trigger's author who can still edit its board (`trigger-readable.ts`). */
  const readableTrigger = createTriggerReader({ isTriggerAccessibleToActor, prisma })

  app.get('/agents/:agentId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ params: AgentIdParamsSchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const { agentId } = parsed.params
    const holder = await resolveAgentTriggerHolder(actorContext, agentId)
    if (!holder) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const triggers = await listSharedAgentTriggers(prisma, agentId, holder)
    return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
  })

  // What those triggers are doing right now, read separately from the records
  // themselves: configuration and run state have different lifetimes, and a
  // client refetches this one on a live cadence without re-reading the config.
  // Same gates as the list above, no weaker.
  app.get('/agents/:agentId/triggers/activity', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ params: AgentIdParamsSchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const { agentId } = parsed.params
    const holder = await resolveAgentTriggerHolder(actorContext, agentId)
    if (!holder) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const activity = await listAgentTriggerActivity(prisma, agentId, holder)
    return createApiResponse(AgentTriggerActivityRecordSchema.array().parse(activity))
  })

  app.post('/agents/:agentId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsedParams = parseRequest({ params: AgentIdParamsSchema }, request, reply)
    if (!parsedParams) {
      return reply
    }
    const { agentId } = parsedParams.params
    const holder = await resolveAgentTriggerHolder(actorContext, agentId)
    if (!holder) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const parsedBody = parseRequest({ body: CreateAgentTriggerBodySchema }, request, reply)
    if (!parsedBody) {
      return reply
    }
    const { body } = parsedBody

    const unreleased = unreleasedTriggerTypeRefusal(body.type)
    if (unreleased) {
      sendApiError(reply, 400, 'TRIGGER_TYPE_UNAVAILABLE', unreleased)
      return reply
    }

    // The Personal Assistant's triggers are its author's own: a type that
    // needs no project channel, posting into their own PA conversation.
    const personalRefusal = holder.authorUserId === null ? null : await personalAssistantTriggerCreateRefusal(prisma, {
      organizationId: actorContext.tenant.organizationId,
      targetChannelId: body.targetChannelId,
      targetThreadId: body.targetThreadId,
      type: body.type,
      userId: holder.authorUserId,
    })
    if (personalRefusal) {
      sendApiError(reply, 400, personalRefusal.code, personalRefusal.message, personalRefusal.field)
      return reply
    }

    // A schedule's fires act as its creator, and so does every fire of a
    // Personal Assistant trigger: the assistant acts for its person.
    const isScheduled = body.type === 'scheduled' || body.type === 'interval'
    const carriesLaunchOrigin = isScheduled || holder.authorUserId !== null
    if (carriesLaunchOrigin && !requireUserActor(actorContext, reply)) {
      return reply
    }

    // Shared with `POST /api/v1/workflows/triggers/:id/reauthorize`, which must capture the
    // identity exactly as creation does — a second copy would be free to drift,
    // and drift here means schedules that authenticate differently depending on
    // which door they came through.
    const captured = carriesLaunchOrigin
      ? captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured })
      : null
    if (captured?.kind === 'no_team') {
      sendApiError(
        reply,
        400,
        'TRIGGER_LAUNCH_ORIGIN_REQUIRED',
        'Scheduled and Personal Assistant triggers require an authenticated user with an active team.',
      )
      return reply
    }
    // A signing deployment cannot fire a schedule whose creator left no UOA
    // identity: it would mint a trigger that fails at every sweep forever.
    // Refuse now, while there is somebody to tell.
    if (captured?.kind === 'no_uoa_identity') {
      sendApiError(
        reply,
        400,
        'TRIGGER_UOA_IDENTITY_REQUIRED',
        'Scheduled and Personal Assistant triggers require an UnlikeOtherAI SSO session. '
          + 'Sign in through SSO and create the trigger again.',
      )
      return reply
    }
    const launchOrigin =
      captured?.kind === 'captured' ? captured.launchOrigin : undefined

    let trigger
    try {
      trigger = await createAgentTrigger(prisma, agentId, body, {
        ...(actorContext.actor.actorType === 'user' ? { authorUserId: actorContext.actor.actorId } : {}),
        ...(actorContext.actionContext.uoaIdentity
          ? { authorUoaIdentity: actorContext.actionContext.uoaIdentity }
          : {}),
        ...(launchOrigin ? { launchOrigin } : {}),
      })
    } catch (error) {
      if (sendTriggerConfigRefusal(reply, error)) return reply
      throw error
    }
    if (!trigger) {
      sendApiError(reply, 400, 'TRIGGER_INVALID', 'Trigger configuration is invalid')
      return reply
    }

    // Arming an automation decides what runs unattended, on whose identity and
    // how often — audited like every other privileged mutation, alongside
    // update/delete/fire and the lifecycle transitions.
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.created',
      resourceType: 'agent_trigger',
      resourceId: trigger.id,
      outcome: 'success',
      metadata: { agentId, type: body.type },
    })

    return sendCreated(reply, AgentTriggerRecordSchema.parse(trigger))
  })

  app.put('/triggers/:triggerId', async (request, reply) => {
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
    const trigger = await getSharedAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const parsedBody = parseRequest({ body: UpdateAgentTriggerBodySchema }, request, reply)
    if (!parsedBody) {
      return reply
    }
    const { body } = parsedBody

    let updated
    try {
      // The editor, for the checks that ask what the person making the edit may
      // read (a document trigger's space); the actor, for the machine-access
      // transitions an edit can cause.
      const uoaIdentity = actorContext.actionContext.uoaIdentity
      updated = await updateSharedAgentTrigger(prisma, scope, body, {
        actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
        ...(actorContext.actor.actorType === 'user'
          ? { editor: { userId: actorContext.actor.actorId, ...(uoaIdentity ? { uoaIdentity } : {}) } }
          : {}),
      })
    } catch (error) {
      if (sendTriggerConfigRefusal(reply, error)) return reply
      throw error
    }
    if (!updated) {
      sendApiError(reply, 400, 'TRIGGER_INVALID', 'Trigger configuration is invalid')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.updated',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
      metadata: { fields: Object.keys(body) },
    })

    // What the save did to a ticket trigger's standing machine access, beside
    // the trigger, so the editor can say it paused access rather than let it
    // happen silently. Absent when it did nothing.
    return createApiResponse({
      ...AgentTriggerRecordSchema.parse(updated),
      ...(updated.machineAccess
        ? { machineAccess: AgentTriggerMachineAccessEffectSchema.parse(updated.machineAccess) }
        : {}),
    })
  })

  app.get('/triggers/:triggerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest({ params: TriggerIdParamsSchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const { triggerId } = parsed.params
    const readable = await readableTrigger(actorContext, triggerId)
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    return createApiResponse(AgentTriggerRecordSchema.parse(readable.record))
  })

  app.delete('/triggers/:triggerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ params: TriggerIdParamsSchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const { triggerId } = parsed.params
    const scope = {
      organizationId: actorContext.tenant.organizationId,
      triggerId,
    }
    const trigger = await getSharedAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const deleted = await deleteSharedAgentTrigger(prisma, scope, {
      actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
    })
    if (!deleted) {
      sendApiError(
        reply,
        409,
        'TRIGGER_DELETE_BLOCKED',
        'Trigger with delivery history cannot be deleted',
      )
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.deleted',
      resourceType: 'agent_trigger',
      resourceId: triggerId,
      outcome: 'success',
    })

    return sendNoContent(reply)
  })

  registerTriggerFireRoute(app, deps)

  // The same readers as the trigger's own page: an owner, or a ticket
  // trigger's author.
  app.get('/triggers/:triggerId/history', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const parsed = parseRequest(
      { params: TriggerIdParamsSchema, query: OptionalLimitQuerySchema },
      request,
      reply,
    )
    if (!parsed) {
      return reply
    }
    const { triggerId } = parsed.params
    const readable = await readableTrigger(actorContext, triggerId)
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    const { scope } = readable

    const rawLimit = parsed.query.limit
    const parsedLimit = rawLimit === undefined ? 20 : Number.parseInt(rawLimit, 10)
    if (Number.isNaN(parsedLimit)) {
      sendApiError(reply, 400, 'INVALID_LIMIT', 'limit must be an integer')
      return reply
    }
    const limit = Math.min(Math.max(parsedLimit, 1), 100)

    const deliveries = await listAgentTriggerDeliveries(prisma, scope, limit)
    return createApiResponse(AgentTriggerDeliveryRecordSchema.array().parse(deliveries))
  })

  app.get('/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const triggers = await listOrganizationTriggers(
      prisma,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
    )
    return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
  })

  app.get('/triggers/scheduled', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const parsed = parseRequest({ query: OptionalLimitQuerySchema }, request, reply)
    if (!parsed) {
      return reply
    }
    const rawLimit = parsed.query.limit
    const parsedLimit = rawLimit === undefined ? 50 : Number.parseInt(rawLimit, 10)
    if (Number.isNaN(parsedLimit)) {
      sendApiError(reply, 400, 'INVALID_LIMIT', 'limit must be an integer')
      return reply
    }

    const triggers = await listScheduledTriggers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      limit: Math.min(Math.max(parsedLimit, 1), 200),
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
  })

  // Inbound intake (public webhook + authenticated event publish) is split into
  // its own module to keep this file under the 500-line cap. Registered last to
  // preserve the original route ordering.
  registerTriggerLifecycleRoutes(app, deps)
  registerTriggerIntakeRoutes(app, deps)
}
