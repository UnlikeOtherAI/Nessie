import { loadLedgerIdentitySettings } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext, type ScheduledTriggerLaunchOrigin } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import {
  type AgentTriggerScope,
  BoardResearchAuthorityError,
  captureScheduledLaunchOrigin,
  deleteAgentTrigger as deleteSharedAgentTrigger,
  EmailTriggerSetupError,
  getAgentTrigger as getSharedAgentTrigger,
  agentTriggerHolderWhere,
  mailRoutingTriggerVisibility,
  personalAssistantTriggerCreateRefusal,
  readOwnPersonalAssistantTriggerHolder,
  TriggerConfigRefusalError,
  unreleasedTriggerTypeRefusal,
  updateAgentTrigger as updateSharedAgentTrigger,
} from '@nessie/team-admin'
import { announceConversationPlaces, triggerConversationPlace } from '@nessie/team-admin/agent-source-conversation'
import type { z } from 'zod'

import type { CreateAgentTriggerBodySchema, UpdateAgentTriggerBodySchema } from '../contracts/triggers.js'
import type { RouteDeps } from '../routes/types.js'
import { emitAuditEvent } from './audit.js'
import { ownDirectRoomTriggerHolder } from './direct-room-trigger-read.js'
import { createAgentTrigger } from './triggers.js'

/*
 * Creating, changing and deleting an agent's trigger as the person asking: the
 * functions behind `POST /api/v1/workflows/agents/:agentId/triggers`, `PUT` and `DELETE
 * /api/v1/workflows/triggers/:triggerId`, and the MCP trigger tools
 * (docs/standards/paired-agents.md → "Agents"). Each refusal is thrown as an
 * `AgentTriggerWriteError` carrying the status, code and words the route
 * answers with, so both doors refuse alike.
 */

export type AgentTriggerWriteDeps = Pick<RouteDeps, 'isTriggerAccessibleToActor' | 'prisma' | 'realtimeHub'
  | 'resolveAgentTriggerHolder'>
export type CreateAgentTriggerBody = z.infer<typeof CreateAgentTriggerBodySchema>
export type UpdateAgentTriggerBody = z.infer<typeof UpdateAgentTriggerBodySchema>

export class AgentTriggerWriteError extends Error {
  override readonly name = 'AgentTriggerWriteError'
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly field?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

// Read once at startup, exactly like the runtime signer itself: whether this
// deployment signs Ledger calls is never a per-request or per-user decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

export const requireOrganizationManager = (actor: AuthorizedActionContext): void => {
  if (!isAdminActor(actor)) throw new AgentTriggerWriteError(403, 'FORBIDDEN', 'Owner or admin access required')
}

/**
 * A refusal the trigger writers throw, as both doors answer it: a typed
 * trigger's names the first field and carries every one; an email trigger's
 * keeps its own code and status.
 */
const triggerRefusal = (error: unknown): AgentTriggerWriteError | null => {
  if (error instanceof EmailTriggerSetupError) {
    return new AgentTriggerWriteError(error.status, error.code, error.message)
  }
  if (error instanceof BoardResearchAuthorityError) {
    return new AgentTriggerWriteError(error.authorityReason === 'unavailable' ? 503 : 403,
      'BOARD_RESEARCH_AUTHORITY_REFUSED', error.message, 'boardResearch', { reason: error.authorityReason })
  }
  if (error instanceof TriggerConfigRefusalError) {
    return new AgentTriggerWriteError(400, error.code, error.message, error.refusals[0]?.path,
      { refusals: error.refusals })
  }
  return null
}

/** Who may add a trigger to this agent; refused before the body is read, as the route always has. */
export const admitAgentTriggerCreate = async (
  deps: AgentTriggerWriteDeps, actor: AuthorizedActionContext, agentId: string,
) => {
  requireOrganizationManager(actor)
  const holder = await deps.resolveAgentTriggerHolder(actor, agentId)
  if (!holder) throw new AgentTriggerWriteError(404, 'AGENT_NOT_FOUND', 'Agent not found')
  return holder
}

export const createAgentTriggerAsPerson = async (
  deps: AgentTriggerWriteDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  holder: NonNullable<Awaited<ReturnType<AgentTriggerWriteDeps['resolveAgentTriggerHolder']>>>,
  body: CreateAgentTriggerBody,
) => {
  const { prisma } = deps
  const unreleased = unreleasedTriggerTypeRefusal(body.type)
  if (unreleased) throw new AgentTriggerWriteError(400, 'TRIGGER_TYPE_UNAVAILABLE', unreleased)

  // The Personal Assistant's triggers are its author's own: a type that
  // needs no project channel, posting into their own PA conversation.
  const personalRefusal = holder.authorUserId === null ? null : await personalAssistantTriggerCreateRefusal(prisma, {
    organizationId: actor.tenant.organizationId,
    targetChannelId: body.targetChannelId,
    targetThreadId: body.targetThreadId,
    teamId: holder.teamId,
    type: body.type,
    userId: holder.authorUserId,
  })
  if (personalRefusal) {
    throw new AgentTriggerWriteError(400, personalRefusal.code, personalRefusal.message, personalRefusal.field)
  }

  // Private fires act as their owner. Team-wide triggers use the same capture
  // to record who armed them and pays for their runs.
  const isScheduled = body.type === 'scheduled' || body.type === 'interval'
  const carriesLaunchOrigin = isScheduled || body.visibility === 'private'
    || holder.authorUserId !== null || actor.actor.actorType === 'user'
  if (carriesLaunchOrigin && actor.actor.actorType !== 'user') {
    throw new AgentTriggerWriteError(403, 'FORBIDDEN', 'User actor required')
  }

  // Shared with `POST /api/v1/workflows/triggers/:id/reauthorize`, which must capture the
  // identity exactly as creation does — a second copy would be free to drift,
  // and drift here means schedules that authenticate differently depending on
  // which door they came through.
  const captured = carriesLaunchOrigin
    ? captureScheduledLaunchOrigin({ actorContext: actor, ledgerSigningConfigured })
    : null
  if (captured?.kind === 'no_team') {
    throw new AgentTriggerWriteError(400, 'TRIGGER_LAUNCH_ORIGIN_REQUIRED',
      'Scheduled and Personal Assistant triggers require an authenticated user with an active team.')
  }
  // A signing deployment cannot fire a schedule whose creator left no UOA
  // identity: it would mint a trigger that fails at every sweep forever.
  // Refuse now, while there is somebody to tell.
  if (captured?.kind === 'no_uoa_identity') {
    throw new AgentTriggerWriteError(400, 'TRIGGER_UOA_IDENTITY_REQUIRED',
      'Scheduled and Personal Assistant triggers require an UnlikeOtherAI SSO session. '
        + 'Sign in through SSO and create the trigger again.')
  }
  const launchOrigin = captured?.kind === 'captured' ? captured.launchOrigin : undefined

  let trigger
  try {
    trigger = await createAgentTrigger(prisma, agentId, body, {
      actorContext: actor,
      ...(actor.actor.actorType === 'user' ? { authorUserId: actor.actor.actorId } : {}),
      ...(actor.actionContext.uoaIdentity ? { authorUoaIdentity: actor.actionContext.uoaIdentity } : {}),
      ...(launchOrigin ? { launchOrigin } : {}),
    })
  } catch (error) {
    throw triggerRefusal(error) ?? error
  }
  if (!trigger) throw new AgentTriggerWriteError(400, 'TRIGGER_INVALID', 'Trigger configuration is invalid')

  // Arming an automation decides what runs unattended, on whose identity and
  // how often — audited like every other privileged mutation, alongside
  // update/delete/fire and the lifecycle transitions.
  await emitAuditEvent(prisma, {
    actorContext: actor,
    action: 'trigger.created',
    resourceType: 'agent_trigger',
    resourceId: trigger.id,
    outcome: 'success',
    metadata: { agentId, type: body.type, visibility: trigger.visibility },
  })
  // A trigger that reports into an agent DM changes that DM's list of conversations (`conversation.updated`).
  await announceConversationPlaces(deps.realtimeHub, [await triggerConversationPlace(prisma, trigger.id)])
  return trigger
}

/** The trigger a change or deletion names, found the way a reader may see it. */
export const admitAgentTriggerChange = async (
  deps: AgentTriggerWriteDeps, actor: AuthorizedActionContext, triggerId: string,
) => {
  requireOrganizationManager(actor)
  const scope = { organizationId: actor.tenant.organizationId, triggerId }
  const trigger = await getSharedAgentTrigger(deps.prisma, scope)
  let accessible = false
  try {
    accessible = trigger !== null && await deps.isTriggerAccessibleToActor(actor, trigger)
  } catch (error) {
    // Reading a shared mailbox's trigger asks the live email authority, which can be unavailable.
    throw triggerRefusal(error) ?? error
  }
  if (!trigger || !accessible) {
    throw new AgentTriggerWriteError(404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
  }
  return { scope: { ...scope, viewerUserId: actor.actor.actorType === 'user' ? actor.actor.actorId : null }, trigger }
}

export const updateAgentTriggerAsPerson = async (
  deps: AgentTriggerWriteDeps,
  actor: AuthorizedActionContext,
  { scope, trigger }: Awaited<ReturnType<typeof admitAgentTriggerChange>>,
  body: UpdateAgentTriggerBody,
  source: 'session' | 'paired_mcp',
) => {
  let launchOrigin: ScheduledTriggerLaunchOrigin | undefined
  if (body.visibility !== undefined && body.visibility !== trigger.visibility) {
    if (source !== 'session' || actor.actionContext.agentCredentialId) {
      throw new AgentTriggerWriteError(403, 'TRIGGER_VISIBILITY_SESSION_REQUIRED',
        'Open this trigger in Nessie to change who it belongs to.', 'visibility',
        { page: `/admin/automations/triggers/${scope.triggerId}` })
    }
    if (actor.actor.actorType !== 'user') {
      throw new AgentTriggerWriteError(403, 'FORBIDDEN', 'User actor required', 'visibility')
    }
    const captured = captureScheduledLaunchOrigin({ actorContext: actor, ledgerSigningConfigured })
    if (captured.kind === 'no_team') {
      throw new AgentTriggerWriteError(400, 'TRIGGER_LAUNCH_ORIGIN_REQUIRED',
        'Changing who a trigger belongs to requires an authenticated user with an active team.', 'visibility')
    }
    if (captured.kind === 'no_uoa_identity') {
      throw new AgentTriggerWriteError(400, 'TRIGGER_UOA_IDENTITY_REQUIRED',
        'Changing who a trigger belongs to requires an UnlikeOtherAI SSO session. Sign in through SSO and try again.',
        'visibility')
    }
    launchOrigin = captured.launchOrigin
  }
  const placedBefore = await triggerConversationPlace(deps.prisma, scope.triggerId)
  let updated
  try {
    // The editor, for the checks that ask what the person making the edit may
    // read (a document trigger's space); the actor, for the machine-access
    // transitions an edit can cause.
    const uoaIdentity = actor.actionContext.uoaIdentity
    updated = await updateSharedAgentTrigger(deps.prisma, scope, body, {
      actorContext: actor,
      actor: { requestId: actor.actionContext.requestId, userId: actor.actor.actorId },
      ...(actor.actor.actorType === 'user'
        ? { editor: { userId: actor.actor.actorId, ...(uoaIdentity ? { uoaIdentity } : {}) } }
        : {}),
      ...(launchOrigin ? { launchOrigin } : {}),
    })
  } catch (error) {
    throw triggerRefusal(error) ?? error
  }
  if (!updated) throw new AgentTriggerWriteError(400, 'TRIGGER_INVALID', 'Trigger configuration is invalid')

  await emitAuditEvent(deps.prisma, {
    actorContext: actor,
    action: 'trigger.updated',
    resourceType: 'agent_trigger',
    resourceId: scope.triggerId,
    outcome: 'success',
    metadata: { fields: Object.keys(body), ...(launchOrigin ? { visibility: updated.visibility } : {}),
      triggerAuditVisibility: trigger.visibility === 'private' ? 'private' : updated.visibility },
  })
  // Where it reported and where it reports now: an edit can rename, move or retire what a DM lists.
  await announceConversationPlaces(deps.realtimeHub,
    [placedBefore, await triggerConversationPlace(deps.prisma, scope.triggerId)])
  return updated
}

export const deleteAgentTriggerAsPerson = async (
  deps: AgentTriggerWriteDeps,
  actor: AuthorizedActionContext,
  scope: AgentTriggerScope,
): Promise<void> => {
  const placed = await triggerConversationPlace(deps.prisma, scope.triggerId)
  const deleted = await deleteSharedAgentTrigger(deps.prisma, { ...scope, teamId: selectedTeamIdOf(actor.tenant) }, {
    actor: { requestId: actor.actionContext.requestId, userId: actor.actor.actorId },
  })
  if (!deleted) {
    throw new AgentTriggerWriteError(409, 'TRIGGER_DELETE_BLOCKED', 'Trigger with delivery history cannot be deleted')
  }
  await emitAuditEvent(deps.prisma, {
    actorContext: actor,
    action: 'trigger.deleted',
    resourceType: 'agent_trigger',
    resourceId: scope.triggerId,
    outcome: 'success',
  })
  await announceConversationPlaces(deps.realtimeHub, [placed])
}

/**
 * Whose triggers on this agent the caller may read, as the agent's Triggers
 * tab lists them: all of an ordinary agent's for an organisation owner or
 * admin; the Personal Assistant's only its own person's. In their own session
 * (`personSession`) a person who is neither reads what they set up in their
 * own DM with the agent (`ownDirectRoomTriggerHolder`), whatever the agent's
 * sharing. Anyone else, MCP and tokens included, is refused as before.
 */
export const admitAgentTriggerRead = async (
  deps: Pick<RouteDeps, 'prisma' | 'resolveAgentTriggerHolder'>, actor: AuthorizedActionContext, agentId: string,
  options: { personSession?: boolean } = {},
) => {
  const holder = await deps.resolveAgentTriggerHolder(actor, agentId)
  try {
    // Never in place of the Personal Assistant's own arm.
    if (options.personSession && (holder === null || holder.authorUserId === null)) {
      const own = await ownDirectRoomTriggerHolder(deps.prisma, actor, agentId)
      if (own) return own
    }
    if (!holder) throw new AgentTriggerWriteError(404, 'AGENT_NOT_FOUND', 'Agent not found')
    const readable = holder.authorUserId === null ? holder
      : await readOwnPersonalAssistantTriggerHolder(deps.prisma, actor, agentId)
    if (!readable) throw new AgentTriggerWriteError(404, 'AGENT_NOT_FOUND', 'Agent not found')
    if (holder.authorUserId === null) requireOrganizationManager(actor)
    if (actor.actor.actorType !== 'user') return readable
    const viewer = { organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
      userId: actor.actor.actorId }
    const base = agentTriggerHolderWhere(agentId, readable, false)
    return { ...readable, mailboxRules: await mailRoutingTriggerVisibility(deps.prisma, viewer, base, actor) }
  } catch (error) {
    if (error instanceof EmailTriggerSetupError) {
      throw new AgentTriggerWriteError(error.status, error.code, error.message)
    }
    throw error
  }
}
