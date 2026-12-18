import { agentTriggerHolderWhere, configureEmailTrigger, listAgentTriggers, mailRoutingTriggerVisibility,
  readClientsEmailTriggerSources,
  readEmailTriggerSetupOptions } from '@nessie/team-admin'
import { EmailTriggerSetupSchema } from '@nessie/schemas'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveDelegatedRequesterUserId, resolveIdentityDelegatedToolIds,
  runDelegatesToRequestingPerson } from '../delegated-identity.js'
import { resolveLiveActingMember } from './access.js'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import { recordPrivateTriggerReceipt } from './own-trigger-scope.js'

/** The same requester admission on reads and writes; an unattended trigger cannot configure itself. */
export const runEmailTriggerSetupTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>, write: boolean,
): Promise<ToolExecutionResult> => {
  const toolName = write ? 'email_trigger_setup' : 'email_trigger_setup_read'
  const requester = resolveDelegatedRequesterUserId({ interactive: context.run.interactive,
    actorType: context.actorContext.actor.actorType, actorId: context.actorContext.actor.actorId,
    effectiveUserId: context.actorContext.actionContext.effectiveUserId })
  const facts = { agentKind: context.agentKind, systemSlug: context.runContext?.agent.systemSlug,
    systemChannelType: context.channel.systemChannelType, dmKey: context.runContext?.channel.dmKey,
    organizationId: context.channel.organizationId }
  if (!requester || (context.agentKind === 'personal_assistant' ? !runDelegatesToRequestingPerson(facts)
    : !resolveIdentityDelegatedToolIds(facts, requester).has(toolName))) {
    throw new Error('Email trigger setup requires the requesting person’s live private PA or Designer turn.')
  }
  if (args.agentId === undefined && context.agentKind !== 'personal_assistant') {
    throw new Error('Agent Designer must name the target agentId for email setup; only a live private PA defaults to itself.')
  }
  const agentId = z.string().uuid().parse(args.agentId === undefined ? context.agentId : args.agentId)
  const member = await resolveLiveActingMember(context)
  const viewer = { organizationId: member.organizationId, teamId: member.teamId,
    userId: member.userId, isManager: member.isOrganizationAdmin }
  const mailDeps = { prisma: context.prisma,
    encryptionKeyRing: context.atRestEncryptionKeyRing ?? resolveWorkerAtRestKeyRing(),
    realtime: context.realtimeTransport }
  const options = await readEmailTriggerSetupOptions(
    context.prisma, viewer, agentId, member.actorContext, undefined, mailDeps,
  )
  if (!options) throw new Error('This agent is not available for email setup in your selected team.')
  const target = await context.prisma.agent.findUnique({ where: { id: agentId }, select: { agentKind: true } })
  const setup = write ? EmailTriggerSetupSchema.parse(Object.fromEntries(
    Object.entries(args).filter(([key]) => key !== 'agentId'))) : null
  // Set up from this chat, not named by the model: a new watch keeps reporting, so it gets its own conversation.
  // That is this tool's default, beside the setup, never a choice the model made: an existing watch is not
  // refused for lacking a conversation the model never asked for.
  let conversationDefault: 'own' | undefined
  if (setup && context.agentKind === 'personal_assistant' && agentId === context.agentId
    && !setup.targetChannelId && !setup.targetThreadId) {
    setup.targetChannelId = context.channel.id
    setup.targetThreadId = context.run.threadId
    if (!setup.conversation) conversationDefault = 'own'
  }
  const holder = {
    authorUserId: target?.agentKind === 'personal_assistant' ? member.userId : null, teamId: member.teamId,
    viewerUserId: member.userId,
  }
  const mailboxRules = write ? undefined : await mailRoutingTriggerVisibility(context.prisma, viewer,
    agentTriggerHolderWhere(agentId, holder, false))
  const output = write ? await configureEmailTrigger(mailDeps, viewer, member.actorContext, agentId, setup!,
    conversationDefault ? { conversationDefault } : {})
    : { agentId, ...options,
      sources: await readClientsEmailTriggerSources(context.prisma, viewer, agentId, member.actorContext),
      watches: (await listAgentTriggers(context.prisma, agentId, { ...holder, mailboxRules }))
        .filter(trigger => Array.isArray(trigger.config?.events) && trigger.config.events.includes('comms.email.received')) }
  if (setup || ('watches' in output && output.watches.some(trigger => trigger.visibility === 'private'))) {
    recordPrivateTriggerReceipt(context, member)
  }
  return { toolName, inputSummary: `agentId=${agentId}`, outputPreview: JSON.stringify(output) }
}
