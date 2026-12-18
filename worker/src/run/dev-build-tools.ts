import {
  channelInTeamWhere, privateTriggerOwnerOf, readTeamSectionPolicy,
  runTriggerContributorsAreCurrent, triggerVisibilityOf,
} from '@nessie/db'
import { readDevBuilds } from '@nessie/executor-manage'
import { agentHoldsExplicitBuiltin, DEV_SECTION_SCOPE } from '@nessie/runtime'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { BUILD_READS, buildDetail, buildListPage, InternalEventDeliveryPayloadSchema, triggerVisibilityRevision } from '@nessie/schemas'
import { resolveProjectAccess } from '@nessie/team-admin'
import { isOccurrenceThread } from '@nessie/team-admin/agent-source-conversation'
import { fireHooksFor } from '../control/internal-event-hooks.js'
import { loadInternalEventWake } from '../control/internal-event-wake.js'
import { devRunTeam } from './dev-thread-authority.js'
import { internalEventRunHolds, internalEventRunOf } from './execute/internal-event-run-setup.js'
import { liveRequesterOf } from './execute/requester-authority.js'
import { revalidateUnattendedTriggerRunAdmission } from './execute/scheduled-trigger-admission.js'
import { launchConversationScope } from './executor-host-output.js'
import { actorContextInTeam, resolveEffectiveUserId, resolveLiveActingMember } from './pa-tools/access.js'
import { requireDelegatedExecutorSurface } from './pa-tools/executor-human-surface.js'
import { isPersonsOwnTurn, loadProjectOperatorFacts, loadTurnMessages, projectTurnRefusal } from './project-operator-admission.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from './tool-types.js'

const denied = () => new Error('Builds are unavailable in this conversation.')

type BuildAccess = Parameters<typeof readDevBuilds>[0]

// Per-subject events have no saved thread. Recheck the original system kickoff
// and the delivery's actual destination without changing trigger health.
const currentEvent = async (ctx: BuiltinToolRuntimeContext, tool: string, triggerId: string,
  deliveryId: string, event: string, payload: unknown, targetThreadId: string | null, runThreadId: string | null) => {
  const { actorContext, agentId, channel, prisma, run } = ctx
  const source = internalEventRunOf(actorContext)
  const envelope = InternalEventDeliveryPayloadSchema.safeParse(payload)
  if (!source || source.deliveryId !== deliveryId || source.entry.name !== event || source.entry.trust !== 'trusted'
    || !internalEventRunHolds(source.entry, tool) || !envelope.success || envelope.data.event !== event
    || envelope.data.threadId !== run.threadId || !['started', 'pended'].includes(envelope.data.outcome)
    // A fixed event's run is in the thread its occurrence was given, as `fixedThreadPlace` stamped it.
    || (source.entry.threads === 'fixed'
      ? !isOccurrenceThread({ trigger: { targetThreadId }, delivery: { runThreadId }, run })
      : targetThreadId !== null)) return false
  const message = await prisma.message.findFirst({ where: { id: run.messageId, threadId: run.threadId,
    role: 'system', deletedAt: null }, select: { metadata: true } })
  const wake = message && await loadInternalEventWake(prisma, {
    metadata: message.metadata, agentId, threadId: run.threadId,
  })
  if (!wake?.live || wake.entry.name !== event || wake.row.id !== triggerId || wake.row.targetChannelId !== channel.id
    || wake.row.organizationId !== channel.organizationId || wake.kickoff.events[0]?.deliveryId !== deliveryId
    || wake.kickoff.subjectKey !== envelope.data.subjectKey) return false
  return (await fireHooksFor(event).recheck(prisma, { entry: wake.entry, trigger: wake.row,
    fire: wake.fire, atRunStart: true, humanAuthorityAdmission: ctx.humanAuthorityAdmission })).kind === 'ok'
}

const authority = async (ctx: BuiltinToolRuntimeContext, toolName: string): Promise<BuildAccess> => {
  const { prisma: db, agentId, actorContext, run, channel, consumedSources,
    executorCommandEncryptionSecret: encryption } = ctx
  const teamId = devRunTeam(ctx)
  const { actor, actionContext, tenant } = actorContext
  const organizationId = channel.organizationId
  if (!consumedSources || !isConsumedSourceSink(consumedSources) || !encryption
    || !ctx.resolvedBuiltinToolIds?.has(toolName) || tenant.organizationId !== organizationId
    || actionContext.agentId !== agentId || actionContext.channelId !== channel.id
    || actionContext.threadId !== run.threadId
    || actionContext.toolId !== toolName || (actionContext.teamId && actionContext.teamId !== teamId)) throw denied()

  const live = await db.run.findFirst({
    where: { id: run.id, agentId, threadId: run.threadId, status: 'running', cancelRequestedAt: null,
      delegationInvocationId: null, ticketWorkId: null, launchParentRunId: null,
      thread: { channelId: channel.id, channel: { organizationId, deletedAt: null, archivedAt: null,
        ...channelInTeamWhere(teamId, resolveEffectiveUserId(ctx)) } },
      agent: { organizationId, deletedAt: null } },
    select: { id: true, threadId: true, triggerId: true, triggerDeliveryId: true, triggerMessageId: true,
      drainedMessageIds: true, principalUserId: true, continuationOfRunId: true, restartOfRunId: true,
      triggerDelivery: { select: { triggerId: true, status: true, source: true, payload: true,
        launchRevision: true, visibilityRevision: true, runThreadId: true } },
      agent: { select: { agentKind: true, teamId: true, toolPolicy: true, systemManaged: true } },
      thread: { select: { channel: { select: { projectId: true, systemChannelType: true, dmKey: true,
        project: { select: { channelRoot: true, archivedAt: true, deletedAt: true } } } } } },
    },
  })
  if (!live || live.agent.agentKind !== ctx.agentKind || live.triggerMessageId !== run.messageId
    || (live.principalUserId && live.principalUserId !== resolveEffectiveUserId(ctx))) throw denied()
  const room = live.thread.channel
  if (!room.project || room.project.deletedAt || room.project.archivedAt || room.projectId !== channel.projectId
    || room.systemChannelType !== channel.systemChannelType || room.dmKey !== channel.dmKey) throw denied()
  const pa = live.agent.agentKind === 'personal_assistant' && live.agent.systemManaged
    && room.systemChannelType === 'personal_assistant'
  if (!agentHoldsExplicitBuiltin(live.agent, toolName)
    || (!pa && (live.agent.agentKind !== 'shared' || live.agent.teamId !== teamId))) throw denied()
  if (await db.toolRegistryEntry.count({ where: { organizationId, builtin: true, scopeKey: 'builtin',
    toolId: toolName, enabled: false } })) throw denied()

  const userId = resolveEffectiveUserId(ctx)
  const projectId = room.project.channelRoot ? undefined : room.projectId ?? undefined
  const base = { db, encryption, projectId }
  if (live.triggerId || live.triggerDeliveryId) {
    if (!live.triggerId || !live.triggerDeliveryId || run.interactive || consumedSources.requester()
      || !await runTriggerContributorsAreCurrent(db, live.id)) throw denied()
    if (!pa && !await db.agentBinding.count({ where: { agentId, channelId: channel.id } })) throw denied()
    const trigger = await db.agentTrigger.findFirst({ where: { id: live.triggerId, agentId, enabled: true,
      retiredAt: null, targetChannelId: channel.id },
      select: { type: true, agentId: true, config: true, launchRevision: true,
        targetThreadId: true, eventName: true } })
    const delivery = live.triggerDelivery
    if (!trigger || !delivery || delivery.triggerId !== live.triggerId || delivery.status !== 'delivered'
      || !['manual', 'interval', 'scheduled', 'webhook', 'event'].includes(trigger.type)
      || (trigger.type === 'manual' && delivery.source !== 'manual')
      || delivery.launchRevision !== trigger.launchRevision
      || (delivery.visibilityRevision ?? undefined) !== triggerVisibilityRevision(trigger.config)) throw denied()
    if (trigger.eventName || delivery.source === 'internal_event' || actionContext.internalEventDeliveryId) {
      if (trigger.type !== 'event' || !trigger.eventName || delivery.source !== 'internal_event'
        || !await currentEvent(ctx, toolName, live.triggerId, live.triggerDeliveryId, trigger.eventName,
          delivery.payload, trigger.targetThreadId, delivery.runThreadId)) throw denied()
    } else if (!isOccurrenceThread({ trigger, delivery, run }) || await revalidateUnattendedTriggerRunAdmission(db, {
        agent: { id: agentId }, channel, run: live, readOnly: true,
      }, actorContext, ctx.humanAuthorityAdmission) !== 'admitted') throw denied()
    if (triggerVisibilityOf(trigger) === 'team') {
      if (userId || run.originatingUserId || actor.actorType !== 'agent' || actor.actorId !== agentId || pa) throw denied()
      // Refuse before recording a source the trigger cannot reuse on its next turn.
      if (!(await readTeamSectionPolicy(db, teamId)).defaults.includes('dev')) throw denied()
      return { ...base, actor: actorContextInTeam(actorContext, teamId), unattended: true,
        agentRun: { agentId, runId: run.id, channelId: channel.id } }
    }
    if (!userId || privateTriggerOwnerOf(trigger) !== userId
      || (actor.actorType === 'user' ? actor.actorId !== userId : actor.actorId !== agentId)) throw denied()
  } else {
    const asker = liveRequesterOf(consumedSources, actorContext)
    if (!asker || !run.interactive || asker.userId !== userId || asker.messageId !== run.messageId
      || run.originatingUserId !== userId) throw denied()
    if (run.batchMessageIds && !run.batchMessageIds.includes(run.messageId)) throw denied()
    const batchMessageIds = [...new Set([run.messageId, ...live.drainedMessageIds, ...(run.batchMessageIds ?? [])])]
    if (pa) {
      await requireDelegatedExecutorSurface(ctx)
      if (!isPersonsOwnTurn({ actorId: userId, threadId: run.threadId, messageId: run.messageId, batchMessageIds,
        run: live, resumedByUserId: run.resumedByUserId ?? null,
        messages: await loadTurnMessages(db, batchMessageIds) })) {
        throw denied()
      }
    } else {
      if (!projectId) throw denied()
      const facts = await loadProjectOperatorFacts(db, {
        actorId: userId, actorType: actor.actorType, agentId, channelId: channel.id, organizationId,
        batchMessageIds,
        effectiveUserId: actionContext.effectiveUserId ?? null, interactive: true, messageId: run.messageId,
        purpose: actionContext.purpose ?? null, resumedByUserId: run.resumedByUserId ?? null,
        runId: run.id, threadId: run.threadId,
      })
      if (facts.channel?.projectId !== projectId || projectTurnRefusal(facts)) throw denied()
    }
  }
  const member = await resolveLiveActingMember(ctx)
  if (member.userId !== userId || member.teamId !== teamId
    || (projectId && await resolveProjectAccess(db, member, projectId) !== 'full')
    || !await db.channel.count({ where: { id: channel.id, organizationId, deletedAt: null, archivedAt: null,
      ...channelInTeamWhere(teamId, userId), OR: [
        ...(!pa && !live.triggerId ? [{ visibility: 'public' as const }] : []),
        { members: { some: { userId: member.userId } } },
      ] } })) {
    throw denied()
  }
  return { ...base, actor: member.actorContext, unattended: !!live.triggerId }
}

export const runDevBuildTool = async (context: BuiltinToolRuntimeContext, toolName: string,
  args: Record<string, unknown>, read = readDevBuilds): Promise<ToolExecutionResult> => {
  const operation = BUILD_READS.find(op => op.id === toolName)
  if (!operation) throw denied()
  const input = operation.schema.parse(args)
  const id = 'buildId' in input ? input.buildId : undefined
  const access = await authority(context, toolName)
  const teamId = access.actor.tenant.teamId
  if (!teamId) throw denied()
  const report = await read({ ...access, ...('taskId' in input && input.taskId ? { taskId: input.taskId } : {}) }, id)
  const job = report.jobs[0]
  if (id && (!job || job.id !== id)) throw new Error('Build unavailable.')
  const result = id && job ? buildDetail(report, job, 'internal', input.buildEvidence) : buildListPage(report, input)
  // A person's machine and principal grants are private even in a shared room.
  // Do not turn that access into consent to share with the entire room.
  const sink = context.consumedSources!.assembled()
  // The room implies its project and channel, never a reader's current Dev permission.
  sink.add({ scopeType: DEV_SECTION_SCOPE, scopeId: teamId })
  if (access.actor.actor.actorType === 'user') sink.add({ scopeType: 'user', scopeId: access.actor.actor.actorId })
  for (const scopeId of new Set(report.jobs.map(item => item.projectId))) sink.add({ scopeType: 'project', scopeId })
  if (access.projectId) sink.add({ scopeType: 'project', scopeId: access.projectId })
  sink.addHostOutputScope(launchConversationScope(context.channel.id))
  return { toolName, inputSummary: id ?? '', outputPreview: JSON.stringify(result) }
}
