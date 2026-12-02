import { BoardResearchAuthorityError, EmailTriggerSetupError } from '@nessie/team-admin'
import { registerTriggerReadRoutes } from './trigger-reads.js'
import { registerTriggerIndexRoutes } from './trigger-index.js'
import { registerEmailTriggerSetupRoutes } from './trigger-email-setup.js'
import { registerEmailTriggerReplyRoutes } from './trigger-email-replies.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentTriggerMachineAccessEffectSchema, type ScheduledTriggerLaunchOrigin } from '@nessie/schemas'

import {
  AgentTriggerDeliveryRecordSchema,
  AgentTriggerRecordSchema,
  CreateAgentTriggerBodySchema,
  FireAgentTriggerBodySchema,
  UpdateAgentTriggerBodySchema,
} from '../contracts/triggers.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { checkPolicy } from '../services/policy.js'
import {
  createAgentTrigger,
  dispatchAgentTrigger,
  getAgentTrigger,
} from '../services/triggers.js'
import { registerTriggerIntakeRoutes } from './trigger-intake.js'
import { registerTriggerLifecycleRoutes } from './trigger-lifecycle.js'
import type { RouteDeps } from './types.js'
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
  updateAgentTrigger as updateSharedAgentTrigger,
} from '@nessie/team-admin'

// Read once at startup, exactly like the runtime signer itself: whether this
// deployment signs Ledger calls is never a per-request or per-user decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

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
 * A typed trigger's field-level refusal, answered as a 400 that names the
 * first field and carries every refusal, instead of the generic sentence.
 */
const sendTriggerConfigRefusal = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof BoardResearchAuthorityError) {
    sendApiError(reply, error.authorityReason === 'unavailable' ? 503 : 403,
      'BOARD_RESEARCH_AUTHORITY_REFUSED', error.message, 'boardResearch', { reason: error.authorityReason })
    return true
  }
  if (!(error instanceof TriggerConfigRefusalError)) return false
  sendApiError(reply, 400, error.code, error.message, error.refusals[0]?.path, { refusals: error.refusals })
  return true
}

export const registerTriggerRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerTriggerIndexRoutes(app, deps)
  registerEmailTriggerSetupRoutes(app, deps)
  registerEmailTriggerReplyRoutes(app, deps)
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    requireUserActor,
    isTriggerAccessibleToActor,
    isTriggerTargetWritableByActor,
    parseHeaderValue,
    resolveAgentTriggerHolder,
  } = deps

  registerTriggerReadRoutes(app, deps)

  app.post('/api/agents/:agentId/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    const holder = await resolveAgentTriggerHolder(actorContext, agentId)
    if (!holder) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const body = parseInput(CreateAgentTriggerBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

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
      teamId: holder.teamId,
      type: body.type,
      userId: holder.authorUserId,
    })
    if (personalRefusal) {
      sendApiError(reply, 400, personalRefusal.code, personalRefusal.message, personalRefusal.field)
      return reply
    }

    // A private trigger's fires act as its creator, and a schedule is private
    // unless it says otherwise; so does every fire of a Personal Assistant
    // trigger, because the assistant acts for its person. A team-wide one keeps
    // the same capture as who armed it (docs/standards/trigger-visibility.md).
    const isScheduled = body.type === 'scheduled' || body.type === 'interval'
    const carriesLaunchOrigin = isScheduled || body.visibility === 'private' || holder.authorUserId !== null
      || actorContext.actor.actorType === 'user'
    if (carriesLaunchOrigin && !requireUserActor(actorContext, reply)) {
      return reply
    }

    // Shared with `POST /api/triggers/:id/reauthorize`, which must capture the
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
        actorContext,
        ...(actorContext.actor.actorType === 'user' ? { authorUserId: actorContext.actor.actorId } : {}),
        ...(actorContext.actionContext.uoaIdentity
          ? { authorUoaIdentity: actorContext.actionContext.uoaIdentity }
          : {}),
        ...(launchOrigin ? { launchOrigin } : {}),
      })
    } catch (error) {
      if (error instanceof EmailTriggerSetupError) {
        sendApiError(reply, error.status, error.code, error.message)
        return reply
      }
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
      metadata: { agentId, type: body.type, visibility: trigger.visibility },
    })

    return reply.code(201).send(createApiResponse(AgentTriggerRecordSchema.parse(trigger)))
  })

  app.put('/api/triggers/:triggerId', async (request, reply) => {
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
    const trigger = await getSharedAgentTrigger(prisma, scope)
    if (!trigger) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    if (!(await isTriggerAccessibleToActor(actorContext, trigger))) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }

    const body = parseInput(UpdateAgentTriggerBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    // Changing whose the trigger is re-stamps the identity its fires carry, so
    // it takes a person's live session, captured exactly as a create captures it.
    let launchOrigin: ScheduledTriggerLaunchOrigin | undefined
    if (body.visibility !== undefined && body.visibility !== trigger.visibility) {
      if (!requireUserActor(actorContext, reply)) return reply
      const captured = captureScheduledLaunchOrigin({ actorContext, ledgerSigningConfigured })
      if (captured.kind !== 'captured') {
        sendApiError(reply, 400, captured.kind === 'no_team' ? 'TRIGGER_LAUNCH_ORIGIN_REQUIRED'
          : 'TRIGGER_UOA_IDENTITY_REQUIRED', captured.kind === 'no_team'
          ? 'Changing who a trigger belongs to requires an authenticated user with an active team.'
          : 'Changing who a trigger belongs to requires an UnlikeOtherAI SSO session. Sign in through SSO and try again.',
        'visibility')
        return reply
      }
      launchOrigin = captured.launchOrigin
    }

    let updated
    try {
      // The editor, for the checks that ask what the person making the edit may
      // read (a document trigger's space); the actor, for the machine-access
      // transitions an edit can cause.
      const uoaIdentity = actorContext.actionContext.uoaIdentity
      updated = await updateSharedAgentTrigger(prisma, scope, body, {
        actorContext,
        actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
        ...(actorContext.actor.actorType === 'user'
          ? { editor: { userId: actorContext.actor.actorId, ...(uoaIdentity ? { uoaIdentity } : {}) } }
          : {}),
        ...(launchOrigin ? { launchOrigin } : {}),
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
      // Whose access its runs have is the privileged part of an edit: named when it moved.
      metadata: { fields: Object.keys(body), ...(launchOrigin ? { visibility: updated.visibility } : {}) },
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

  app.delete('/api/triggers/:triggerId', async (request, reply) => {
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

    return reply.code(204).send()
  })

  app.post('/api/triggers/:triggerId/fire', async (request, reply) => {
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

    if (!(await isTriggerTargetWritableByActor(actorContext, trigger))) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Trigger target is not writable by this actor')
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

  // Inbound intake (public webhook + authenticated event publish) is split into
  // its own module to keep this file under the 500-line cap. Registered last to
  // preserve the original route ordering.
  registerTriggerLifecycleRoutes(app, deps)
  registerTriggerIntakeRoutes(app, deps)
}
