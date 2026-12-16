import { channelInTeamWhere, projectInTeamWhere } from '@nessie/db'
import { devThreadGrantees, DEV_T3_CATALOG_ID } from '@nessie/mcp-manage'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { DEV_SECTION_SCOPE, canUserReadRunDerivedRecord, privateTicketOwnerGrantForActor,
  resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import { projectTaskVisibilityFor, projectTaskVisibilityWhere, resolveProjectAccess } from '@nessie/team-admin'
import { sharedAgentDmKey } from '@nessie/schemas'
import { liveRequesterOf } from './execute/requester-authority.js'
import { launchConversationScope } from './executor-host-output.js'
import { loadProjectOperatorFacts, requesterTurnRefusal } from './project-operator-admission.js'
import { resolveLiveActingMember, resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const denied = () => new DevThreadDenied('No access to this ticket thread.')

export class DevThreadDenied extends Error {}
export function devRunTeam(ctx: BuiltinToolRuntimeContext) {
  const teamId = resolveRunTeamId(ctx)
  if (ctx.actorContext.tenant.teamId && ctx.actorContext.tenant.teamId !== teamId) throw denied()
  return teamId
}

const liveRun = (ctx: BuiltinToolRuntimeContext) => ctx.prisma.run.findFirst({
  where: { id: ctx.run.id, threadId: ctx.run.threadId, agentId: ctx.agentId, status: 'running',
    cancelRequestedAt: null, agent: { organizationId: ctx.actorContext.tenant.organizationId } },
  include: { ticketWork: true, agent: true },
})

type SetupRequester = { userId: string; messageId: string }
const isSetupTurn = ({ run }: BuiltinToolRuntimeContext, live: NonNullable<Awaited<ReturnType<typeof liveRun>>>,
  asker: SetupRequester) => !(asker.messageId !== run.messageId || !run.interactive || live.triggerId
    || live.continuationOfRunId || live.restartOfRunId || run.resumedByUserId
    || live.triggerDeliveryId || live.delegationInvocationId || live.launchParentRunId
    || (live.principalUserId && live.principalUserId !== asker.userId)
    || (run.batchMessageIds && !run.batchMessageIds.includes(run.messageId)))

export const isManagerSetupTurn = async (ctx: BuiltinToolRuntimeContext, asker: SetupRequester) => {
  const live = await liveRun(ctx)
  return live && !live.ticketWorkId && !live.agent.deletedAt
    && live.agent.systemSlug === ctx.runContext?.agent.systemSlug
    && (live.agent.systemSlug === 'project-manager' || live.agent.systemSlug === 'agent-designer')
    && isSetupTurn(ctx, live, asker)
}

async function verifiedTicket(ctx: BuiltinToolRuntimeContext, run: Awaited<ReturnType<typeof liveRun>>) {
  if (!run?.ticketWork) return null
  const work = run.ticketWork
  const organizationId = ctx.actorContext.tenant.organizationId
  const teamId = devRunTeam(ctx)
  if (work.status !== 'active' || work.endedAt || work.threadId !== run.threadId || work.agentId !== ctx.agentId
    || work.organizationId !== organizationId || !await ctx.prisma.task.count({ where: {
      id: work.taskId, organizationId, projectId: work.projectId,
      project: { is: { deletedAt: null, ...projectInTeamWhere(teamId) } },
    } })) throw denied()
  if (run.agent.visibility === 'private' && !await resolvePrivateTicketWorkAuthority(ctx.prisma, {
    organizationId, agentId: ctx.agentId, taskId: work.taskId, ticketWorkId: work.id, runId: run.id,
    threadId: run.threadId, mode: 'mutate',
  }, { ownerGrant: privateTicketOwnerGrantForActor(ctx.actorContext) })) throw denied()
  ctx.consumedSources?.add({ scopeType: 'project', scopeId: work.projectId })
  return work
}

export async function devCapacityTicket(ctx: BuiltinToolRuntimeContext) {
  return verifiedTicket(ctx, await liveRun(ctx))
}

async function grantedInstance(ctx: BuiltinToolRuntimeContext, instanceId: string) {
  const organizationId = ctx.actorContext.tenant.organizationId
  const [instance, granted] = await Promise.all([
    ctx.prisma.mcpServerInstance.findFirst({ where: { id: instanceId, organizationId, scopeType: 'user',
      catalogEntryId: DEV_T3_CATALOG_ID }, select: { installedBy: true, scopeId: true } }),
    devThreadGrantees(ctx.prisma, instanceId, organizationId),
  ])
  return instance && instance.installedBy === instance.scopeId && granted.includes(ctx.agentId) ? instance : null
}

/** Read authority only. This result is never accepted by the launch or session tools. */
export async function authorizeDevReadiness(ctx: BuiltinToolRuntimeContext, projectId?: string) {
  const { actorContext, agentId, channel, consumedSources, prisma, run } = ctx
  const organizationId = actorContext.tenant.organizationId
  const teamId = devRunTeam(ctx)
  if (!consumedSources || !isConsumedSourceSink(consumedSources) || channel.organizationId !== organizationId
    || (actorContext.actionContext.teamId && actorContext.actionContext.teamId !== teamId)) throw denied()
  const live = await liveRun(ctx)
  if (!live || live.agent.deletedAt || live.agent.teamId !== teamId || live.agent.agentKind !== 'shared'
    || live.agent.parentAgentId || live.agent.systemManaged || live.agent.systemSlug) throw denied()
  if (live.ticketWorkId) {
    const ticket = await verifiedTicket(ctx, live)
    if (!ticket || (projectId && projectId !== ticket.projectId)
      || !await prisma.thread.count({ where: { id: live.threadId, channelId: channel.id,
        channel: { organizationId, ...channelInTeamWhere(teamId) } } })) throw denied()
    return { organizationId, teamId, projectId: ticket.projectId, taskId: ticket.taskId, requesterId: null }
  }
  const asker = liveRequesterOf(consumedSources, actorContext)
  if (!projectId || !asker || !isSetupTurn(ctx, live, asker)) throw denied()
  const { userId } = asker
  const facts = await loadProjectOperatorFacts(prisma, {
    actorId: userId, actorType: actorContext.actor.actorType, agentId, channelId: channel.id, organizationId,
    batchMessageIds: [run.messageId, ...live.drainedMessageIds, ...(run.batchMessageIds ?? [])],
    effectiveUserId: actorContext.actionContext.effectiveUserId, interactive: run.interactive === true,
    messageId: run.messageId, purpose: actorContext.actionContext.purpose, resumedByUserId: run.resumedByUserId,
    runId: run.id, threadId: run.threadId,
  })
  if (requesterTurnRefusal(facts) || (!facts.channel?.dmKey && facts.channel?.projectId !== projectId)) throw denied()
  const member = await resolveLiveActingMember(ctx)
  if (member.userId !== userId || member.teamId !== teamId
    || !await prisma.project.count({ where: { id: projectId, organizationId, ...projectInTeamWhere(teamId),
      channelRoot: false, archivedAt: null, deletedAt: null } })
    || await resolveProjectAccess(prisma, member, projectId) !== 'full'
    || !await prisma.thread.count({ where: { id: run.threadId, channelId: channel.id, channel: {
      organizationId, ...channelInTeamWhere(teamId), ...(facts.channel?.dmKey ? {
        dmKey: sharedAgentDmKey({ organizationId, teamId, userId, agentId }),
        members: { some: { userId }, every: { userId } }, agentBindings: { every: { agentId } },
      } : { OR: [{ visibility: 'public' }, { members: { some: { userId } } }] }),
    } } })) throw denied()
  return { organizationId, teamId, projectId, taskId: null, requesterId: userId,
    privateChat: Boolean(facts.channel?.dmKey) }
}

export async function devReadinessEnvironments(ctx: BuiltinToolRuntimeContext,
  access: Awaited<ReturnType<typeof authorizeDevReadiness>>, environmentId?: string) {
  const { organizationId, teamId, requesterId } = access
  const rows = await ctx.prisma.devEnvironment.findMany({ where: {
    organizationId, teamId, instanceId: { not: null }, ...(environmentId ? { id: environmentId } : {}),
  }, take: environmentId ? 1 : 201, orderBy: { id: 'asc' } })
  const environments = []
  const sink = ctx.consumedSources!.assembled()
  let truncated = rows.length > 200
  for (const env of rows.slice(0, 200)) {
    if (!env.instanceId) continue
    const instance = await grantedInstance(ctx, env.instanceId)
    if (!instance || (requesterId && requesterId !== instance.installedBy)) continue
    if (environments.length === 8) { truncated = true; break }
    // The personal grant never makes its output a requested share, even in the owner's room.
    sink.add({ scopeType: DEV_SECTION_SCOPE, scopeId: teamId })
    sink.add({ scopeType: 'user', scopeId: instance.installedBy })
    sink.add({ scopeType: 'project', scopeId: access.projectId })
    sink.addHostOutputScope(launchConversationScope(ctx.channel.id))
    environments.push({ ...env, instanceId: env.instanceId })
  }
  return { environments, truncated, emptyState: !environmentId && !rows.length
    ? 'no_environment' as const : 'not_granted' as const }
}

export async function authorizeDevEnvironment(ctx: BuiltinToolRuntimeContext, environmentId: string, taskId?: string) {
  const { prisma, consumedSources } = ctx
  if (!consumedSources || !isConsumedSourceSink(consumedSources)) throw denied()
  const teamId = devRunTeam(ctx)
  const organizationId = ctx.actorContext.tenant.organizationId
  const env = await prisma.devEnvironment.findFirst({ where: { id: environmentId, organizationId, teamId } })
  if (!env?.instanceId) throw denied()
  const [instance, run] = await Promise.all([grantedInstance(ctx, env.instanceId), liveRun(ctx)])
  if (!instance || !run) throw denied()
  let projectId: string | null = null
  if (run.ticketWorkId) {
    const work = await verifiedTicket(ctx, run)
    if (!work || (taskId && work.taskId !== taskId)) throw denied()
    projectId = work.projectId
  } else {
    const asker = consumedSources.requester()
    if (ctx.agentKind !== 'personal_assistant' || run.agent.agentKind !== 'personal_assistant' || !run.agent.systemManaged
      || !ctx.run.interactive
      || !asker || asker.userId !== instance.installedBy || asker.messageId !== ctx.run.messageId
      || (run.principalUserId !== null && run.principalUserId !== asker.userId) || run.triggerId !== null
      || run.agent.delegationMode !== 'act_as_requesting_user'
      || (run.agent.ownerUserId !== null && run.agent.ownerUserId !== asker.userId)) throw denied()
    const member = await resolveLiveActingMember(ctx)
    if (member.userId !== asker.userId || member.teamId !== teamId) throw denied()
    if (taskId) {
      const task = await prisma.task.findFirst({ where: { id: taskId, organizationId,
        project: { is: { deletedAt: null, ...projectInTeamWhere(teamId) } } },
        select: { projectId: true, runId: true } })
      if (!task?.projectId) throw denied()
      if (!await canUserReadRunDerivedRecord(prisma, {
        organizationId, sourceActor: member.actorContext, runId: task.runId,
        uoaIdentity: member.actorContext.actionContext.uoaIdentity, userId: member.userId,
      }) || !await prisma.task.count({
        where: { id: taskId, ...projectTaskVisibilityWhere(await projectTaskVisibilityFor(prisma, member)) },
      })) throw denied()
      projectId = task.projectId
      consumedSources.add({ scopeType: 'project', scopeId: task.projectId })
    }
  }
  consumedSources.add({ scopeType: 'user', scopeId: instance.installedBy })
  return { env: { ...env, instanceId: env.instanceId }, ownerUserId: run.ticketWorkId ? null : instance.installedBy,
    triggerId: run.triggerId, organizationId, teamId, projectId }
}

export async function authorizeDevThread(ctx: BuiltinToolRuntimeContext, environmentId: string, taskId: string) {
  const auth = await authorizeDevEnvironment(ctx, environmentId, taskId)
  if (!auth.projectId) throw denied()
  return { ...auth, projectId: auth.projectId }
}
