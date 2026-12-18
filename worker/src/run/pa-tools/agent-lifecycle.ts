import { agentRealtimeScopes, channelInTeamWhere } from '@nessie/db'
import {
  EXPLICIT_START_DELIVERY,
  agentTriggerHolderWhere,
  agentTriggerScopeWhere,
  canReadMailRoutingTrigger,
  checkPolicy,
  deleteAgent,
  deleteAgentTrigger,
  hasMailRoutingTrigger,
  isAgentAccessibleToActor,
  isTriggerVisibleTo,
  listAgentTriggers,
  loadChannelForAgentManagement,
  mailRoutingTriggerVisibility,
  standingPolicyTriggerEditSentence,
  triggerVisibilityOf,
  unbindAgentFromChannel,
  updateAgentTrigger,
  visibleTriggerWhere,
} from '@nessie/team-admin'
import { repositoryStatus } from './repository-setup.js'
import { repositoryCallbackLabel, readRepositorySource, AgentTriggerStatusSchema, AgentTriggerVisibilitySchema, parseAgentId } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireOrganizationAdminMember, resolveActingMember } from './access.js'
import { resolveOperatorAwareMember } from './project-operator.js'
import { assertAgentOfProject, assertOperatorTriggerUpdateScope } from './provisioning-operator-trigger.js'
import { emitWorkerAuditEvent } from '../execute/policy.js'
import { announceConversationPlaces, triggerConversationPlace } from '@nessie/team-admin/agent-source-conversation'
import {
  assertOwnTriggerScope, canManagePrivateTriggersInConversation, captureChatTriggerOrigin,
  PRIVATE_TRIGGER_CONVERSATION_REQUIRED, recordPrivateTriggerReceipt,
} from './own-trigger-scope.js'
import { describeResolvedTriggerScope } from './provisioning-document-trigger.js'
import { formatTriggerMarkdownLink } from './tool-output.js'

const Id = z.string().uuid()

// A trigger as agent_trigger_create links it: the triggerId agent_trigger_update
// and agent_trigger_delete take is the link's last segment, and a person can
// follow it. A raw `triggerId=<uuid>` was copied into the reply as it stood.
const triggerLink = (trigger: { id: string; name?: string | null; type: string }): string =>
  formatTriggerMarkdownLink({ id: trigger.id, name: trigger.name ?? `${trigger.type} trigger` })

const requireAccessibleAgent = async (context: BuiltinToolRuntimeContext, agentId: string) => {
  const member = await resolveActingMember(context)
  requireOrganizationAdminMember(member, 'manage another agent’s lifecycle')
  if (!await isAgentAccessibleToActor(context.prisma, member.actorContext, agentId)) {
    throw new Error('Agent not found.')
  }
  return member
}

export const runAgentTriggerListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId } = z.object({ agentId: Id }).parse(input)
  const { face, member, operatorProjectId } = await resolveOperatorAwareMember(context, 'agent_trigger_list')
  await requireAccessibleAgent(context, agentId)
  await assertOwnTriggerScope(context, member, agentId)
  if (operatorProjectId) await assertAgentOfProject(context, agentId, operatorProjectId)
  const ownPrivate = canManagePrivateTriggersInConversation(context, member)
  const holder = { authorUserId: null, viewerUserId: ownPrivate ? member.userId : null } as const
  const conversationVisibility = visibleTriggerWhere(holder.viewerUserId)
  // Mailbox entitlement adds an account gate. The tool still needs the trigger's conversation audience.
  const mailboxRules = await mailRoutingTriggerVisibility(context.prisma, member, {
    AND: [agentTriggerHolderWhere(agentId, holder, false), conversationVisibility],
  })
  const records = await listAgentTriggers(context.prisma, agentId, {
    ...holder, mailboxRules: { AND: [conversationVisibility, mailboxRules] },
  })
  const scoped = face === 'project_operator' ? new Set((await context.prisma.agentTrigger.findMany({
    where: { agentId, targetChannel: { AND: [channelInTeamWhere(member.teamId, member.userId),
      ...(operatorProjectId ? [{ projectId: operatorProjectId }] : [])] } }, select: { id: true },
  })).map((trigger) => trigger.id)) : null
  const triggers = scoped ? records.filter((trigger) => scoped.has(trigger.id)) : records
  if (triggers.some((trigger) => trigger.visibility === 'private')) recordPrivateTriggerReceipt(context, member)
  const lines = triggers.map((trigger) => {
    const source = readRepositorySource(trigger.config)
    return `- ${triggerLink(trigger)} | type=${trigger.type} | status=${trigger.done ? 'done' : trigger.status}`
      + ` | enabled=${trigger.enabled} | visibility=${trigger.visibility}`
      + (source ? ' ' + repositoryStatus(source) : '')
  })
  if (lines.length === 0) {
    lines.push(ownPrivate ? 'This agent has no visible triggers.' : 'This agent has no team-wide triggers here.')
  }
  if (!ownPrivate) lines.push(PRIVATE_TRIGGER_CONVERSATION_REQUIRED)
  return {
    inputSummary: `agentId=${agentId}`,
    outputPreview: lines.join('\n'),
    toolName: 'agent_trigger_list',
  }
}

const AgentTriggerUpdateInputSchema = z.object({
  triggerId: Id,
  enabled: z.boolean().optional(),
  status: AgentTriggerStatusSchema.optional(),
  name: z.string().min(1).nullable().optional(),
  description: z.string().min(1).nullable().optional(),
  config: z.record(z.unknown()).optional(),
  nextRunAt: z.string().nullable().optional(),
  targetChannelId: Id.nullable().optional(),
  targetThreadId: Id.nullable().optional(),
  visibility: AgentTriggerVisibilitySchema.optional(),
})

export const runAgentTriggerUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentTriggerUpdateInputSchema.parse(input)
  const { member, operatorProjectId } = await resolveOperatorAwareMember(context, 'agent_trigger_update')
  requireOrganizationAdminMember(member, 'update an agent’s trigger')
  const viewerUserId = canManagePrivateTriggersInConversation(context, member) ? member.userId : null
  const triggerScope = { organizationId: member.organizationId, triggerId: args.triggerId, viewerUserId }
  const trigger = await context.prisma.agentTrigger.findFirst({
    where: {
      ...agentTriggerScopeWhere(triggerScope),
      agent: { organizationId: member.organizationId },
      deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
    },
  })
  const mailboxRouting = hasMailRoutingTrigger(trigger?.config)
  // Somebody else's private trigger is not found, exactly as a missing one.
  if (!trigger?.agentId || !isTriggerVisibleTo(trigger, viewerUserId) || !await isAgentAccessibleToActor(
    context.prisma,
    member.actorContext,
    trigger.agentId,
  ) || (mailboxRouting && !await canReadMailRoutingTrigger(context.prisma, member, trigger))) {
    throw new Error('Trigger not found.')
  }
  const visibility = triggerVisibilityOf(trigger)
  const visibilityChanged = args.visibility !== undefined && args.visibility !== visibility
  const actor = context.actorContext.actor
  const ownLiveTurn = context.run?.interactive === true && actor.actorType === 'user' && actor.actorId === member.userId
  if (visibilityChanged) {
    if (!ownLiveTurn) {
      throw new Error('Changing who a trigger belongs to requires the requesting person’s own live turn.')
    }
    if (!viewerUserId) throw new Error(PRIVATE_TRIGGER_CONVERSATION_REQUIRED)
  }
  await assertOwnTriggerScope(context, member, trigger.agentId, trigger, false)
  await assertOwnTriggerScope(context, member, trigger.agentId, {
    targetChannelId: args.targetChannelId === undefined ? trigger.targetChannelId : args.targetChannelId,
    targetThreadId: args.targetThreadId === undefined ? trigger.targetThreadId : args.targetThreadId,
  }, !(args.enabled === false || args.status === 'paused'))
  // On the operator face: a trigger of this project, of itself or an agent in
  // it, and staying in this project.
  if (operatorProjectId) await assertOperatorTriggerUpdateScope(context, { args, operatorProjectId, trigger })
  // A ticket or document trigger's refusal names its fields
  // (`TriggerConfigRefusalError`), and travels to the model as it is; every
  // other type answers null. The live requester is the editor, asked whether
  // they can read a document trigger's space.
  if ((args.targetChannelId !== undefined || args.targetThreadId !== undefined)
    && mailboxRouting && !ownLiveTurn) {
    throw new Error('Changing a shared email destination requires the requesting person’s own live turn.')
  }
  const uoaIdentity = member.actorContext.actionContext.uoaIdentity
  const launchOrigin = visibilityChanged ? captureChatTriggerOrigin(context, member) : undefined
  const placedBefore = await triggerConversationPlace(context.prisma, trigger.id)
  const updated = await updateAgentTrigger(context.prisma, triggerScope, args, {
    actorContext: member.actorContext,
    actor: { requestId: member.actorContext.actionContext.requestId, userId: member.actorContext.actor.actorId },
    editor: { userId: member.userId, ...(uoaIdentity ? { uoaIdentity } : {}) },
    ...(launchOrigin ? { launchOrigin } : {}),
  })
  if (!updated) throw new Error('Trigger configuration is invalid.')
  if (visibility === 'private' || updated.visibility === 'private') recordPrivateTriggerReceipt(context, member)
  const scope = await describeResolvedTriggerScope(context, member, updated)
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'trigger.updated',
    metadata: { fields: Object.keys(args).filter((key) => key !== 'triggerId'),
      triggerAuditVisibility: visibility === 'private' ? 'private' : updated.visibility,
      ...(visibilityChanged ? { visibility: updated.visibility } : {}) },
    outcome: 'success',
    resourceId: trigger.id,
    resourceType: 'agent_trigger',
  })
  const agentId = parseAgentId(trigger.agentId)
  await context.realtimeTransport.publishWs([
    { kind: 'agent', agentId },
  ], {
    data: { agentId },
    event: 'agent.updated',
  })
  // Where it reported and where it reports now, when either is an agent DM (`conversation.updated`).
  await announceConversationPlaces(context.realtimeTransport,
    [placedBefore, await triggerConversationPlace(context.prisma, trigger.id)])
  return {
    inputSummary: `triggerId=${args.triggerId}`,
    outputPreview: [
      `Updated ${triggerLink(updated)} | status=${updated.status} | enabled=${updated.enabled}`
        + ` | visibility=${updated.visibility}`,
      // The one machine-access consequence an edit can have, said as the editor warns it.
      ...(updated.machineAccess ? [standingPolicyTriggerEditSentence(updated.machineAccess)] : []),
      ...scope,
    ].join('\n'),
    toolName: 'agent_trigger_update',
  }
}

export const runAgentTriggerDeleteTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { triggerId } = z.object({ triggerId: Id }).parse(input)
  const { member, operatorProjectId } = await resolveOperatorAwareMember(context, 'agent_trigger_delete')
  requireOrganizationAdminMember(member, 'delete another agent’s trigger')
  const viewerUserId = canManagePrivateTriggersInConversation(context, member) ? member.userId : null
  const triggerScope = { organizationId: member.organizationId, triggerId, viewerUserId }
  const trigger = await context.prisma.agentTrigger.findFirst({
    where: {
      ...agentTriggerScopeWhere(triggerScope),
      agent: { organizationId: member.organizationId },
      deliveries: { none: { source: EXPLICIT_START_DELIVERY } },
    },
    select: {
      agentId: true, config: true, id: true, scopeProjectId: true,
      targetChannelId: true, targetThreadId: true, type: true,
    },
  })
  if (!trigger?.agentId || !isTriggerVisibleTo(trigger, viewerUserId) || !await isAgentAccessibleToActor(
    context.prisma,
    member.actorContext,
    trigger.agentId,
  ) || (hasMailRoutingTrigger(trigger.config) && !await canReadMailRoutingTrigger(context.prisma, member, trigger))) {
    throw new Error('Trigger not found.')
  }
  await assertOwnTriggerScope(context, member, trigger.agentId, trigger, false)
  if (operatorProjectId) await assertOperatorTriggerUpdateScope(context, { args: {}, operatorProjectId, trigger })
  const placed = await triggerConversationPlace(context.prisma, triggerId)
  if (!await deleteAgentTrigger(context.prisma, { ...triggerScope, teamId: member.teamId }, {
    actor: { requestId: member.actorContext.actionContext.requestId, userId: member.actorContext.actor.actorId },
  })) {
    throw new Error('Trigger with delivery history cannot be deleted.')
  }
  if (triggerVisibilityOf(trigger) === 'private') recordPrivateTriggerReceipt(context, member)
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'trigger.deleted',
    outcome: 'success',
    resourceId: triggerId,
    resourceType: 'agent_trigger',
  })
  const agentId = parseAgentId(trigger.agentId)
  await context.realtimeTransport.publishWs([
    { kind: 'agent', agentId },
  ], {
    data: { agentId },
    event: 'agent.updated',
  })
  await announceConversationPlaces(context.realtimeTransport, [placed])
  const repository = readRepositorySource(trigger.config)
  return {
    inputSummary: `triggerId=${triggerId}`,
    outputPreview: `Deleted triggerId=${triggerId}.` + (repository
      ? ' On ' + repository.host + '/' + repository.repository + ', remove only the webhook for '
        + repositoryCallbackLabel(repository, triggerId) + '. Host settings were left unchanged.' : ''),
    toolName: 'agent_trigger_delete',
  }
}

export const runAgentUnbindChannelTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId, channelId } = z.object({ agentId: Id, channelId: Id }).parse(input)
  const member = await resolveActingMember(context)
  if (!member.isOrganizationAdmin) {
    throw new Error(
      `Only an organisation owner or admin can unbind an agent (your role is "${member.role}").`,
    )
  }
  const channel = await loadChannelForAgentManagement(context.prisma, {
    channelId,
    isOrganizationAdmin: member.isOrganizationAdmin,
    organizationId: member.organizationId,
    teamId: member.teamId,
    userId: member.userId,
  })
  if (channel.kind === 'not_found') throw new Error('Channel not found.')
  if (channel.kind === 'system_managed') {
    throw new Error('System-managed conversation bindings are owned by their bootstrap.')
  }
  const policy = await checkPolicy(context.prisma, {
    ...member.actorContext,
    actionContext: { ...member.actorContext.actionContext, toolId: undefined },
  }, 'agent', 'bind', { agentId, channelId })
  if (!policy.allowed) throw new Error(`Agent unbinding denied by policy: ${policy.reasonCode}`)
  await unbindAgentFromChannel(context.prisma, {
    agentId,
    channelId,
    organizationId: member.organizationId,
  })
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'agent.unbound',
    metadata: { channelId },
    outcome: 'success',
    resourceId: agentId,
    resourceType: 'agent',
  })
  const parsedAgentId = parseAgentId(agentId)
  await context.realtimeTransport.publishWs([
    { kind: 'agent', agentId: parsedAgentId },
  ], {
    data: { agentId: parsedAgentId },
    event: 'agent.updated',
  })
  return {
    inputSummary: `agentId=${agentId} channelId=${channelId}`,
    outputPreview: `Unbound agentId=${agentId} from channelId=${channelId}.`,
    toolName: 'agent_unbind_channel',
  }
}

export const runAgentDeleteTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { agentId } = z.object({ agentId: Id }).parse(input)
  const member = await resolveActingMember(context)
  const outcome = await deleteAgent(context.prisma, member.actorContext, agentId)
  if (outcome.kind === 'not_found') throw new Error('Agent not found.')
  if (outcome.kind === 'refused') throw new Error(outcome.message)
  await emitWorkerAuditEvent(context.prisma, member.actorContext, {
    action: 'agent.deleted',
    outcome: 'success',
    resourceId: outcome.agentId,
    resourceType: 'agent',
  })
  const deletedAgentId = parseAgentId(outcome.agentId)
  await context.realtimeTransport.publishWs(
    await agentRealtimeScopes(context.prisma, { agentId: deletedAgentId, organizationId: member.organizationId }),
  {
    data: { agentId: deletedAgentId },
    event: 'agent.updated',
  })
  return {
    inputSummary: `agentId=${agentId}`,
    outputPreview: `Deleted agentId=${agentId}; its bindings, triggers, queued work, mailbox, and standing access were revoked.`,
    toolName: 'agent_delete',
  }
}
