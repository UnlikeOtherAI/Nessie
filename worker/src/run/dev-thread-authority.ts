import { allowsExternalTicketLaunch } from '@nessie/executor-manage'
import { channelInTeamWhere, isConversationDelivery, memberCanUseTeamSection, projectInTeamWhere } from '@nessie/db'
import { devThreadGrantees, DEV_T3_CATALOG_ID } from '@nessie/mcp-manage'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { DEV_SECTION_SCOPE, canUserReadRunDerivedRecord, privateTicketOwnerGrantForActor,
  resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import { projectTaskVisibilityFor, projectTaskVisibilityWhere, readMemberSupervision,
  resolveProjectAccess } from '@nessie/team-admin'
import { sharedAgentDmKey } from '@nessie/schemas'
import { liveRequesterOf } from './execute/requester-authority.js'
import { launchConversationScope } from './executor-host-output.js'
import { loadProjectOperatorFacts, requesterTurnRefusal } from './project-operator-admission.js'
import { resolveLiveActingMember, resolveRunTeamId } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const denied = () => new DevThreadDenied('No access to this ticket thread.')

export class DevThreadDenied extends Error {}

/** Shared predicate for Dev ticket launch authority: `dev_thread_start` is resolved in the run's toolset. */
export const hasDevTicketLaunchTool = (resolvedToolIds: ReadonlySet<string> | null | undefined): boolean =>
  Boolean(resolvedToolIds?.has('dev_thread_start'))

/** Placing a session in its project's group by default still takes the agent's own `dev_thread_group` grant. */
export const mayGroupDevThreads = (resolvedToolIds: ReadonlySet<string> | null | undefined): boolean =>
  Boolean(resolvedToolIds?.has('dev_thread_group'))

export function devRunTeam(ctx: BuiltinToolRuntimeContext) {
  const teamId = resolveRunTeamId(ctx)
  if (ctx.actorContext.tenant.teamId && ctx.actorContext.tenant.teamId !== teamId) throw denied()
  return teamId
}

const setupRemedies = {
  live_turn: 'Send a new message in your DM with the agent or in a project room you have joined.',
  selected_team: 'Select the team that owns this conversation.',
  team_membership: 'Ask a team administrator for membership in the selected team.',
  project_access: 'Choose an active project in the selected team that you can edit.',
  dev_section: 'Ask a team administrator for access to Dev.',
  supervision: 'Ask the team administrator who manages your supervised access.',
} as const
const setupDenied = (missing: keyof typeof setupRemedies) => new DevThreadDenied(JSON.stringify({
  error: 'No access to T3 Code setup.', missing, nextStep: setupRemedies[missing],
}))

const liveRun = (ctx: BuiltinToolRuntimeContext) => ctx.prisma.run.findFirst({
  where: { id: ctx.run.id, threadId: ctx.run.threadId, agentId: ctx.agentId, status: 'running',
    cancelRequestedAt: null, agent: { organizationId: ctx.actorContext.tenant.organizationId } },
  include: { ticketWork: true, agent: true, triggerDelivery: { select: { source: true, payload: true } } },
})

type SetupRequester = { userId: string; messageId: string }
const isSetupTurn = ({ run }: BuiltinToolRuntimeContext, live: NonNullable<Awaited<ReturnType<typeof liveRun>>>,
  asker: SetupRequester) => !(asker.messageId !== run.messageId || !run.interactive
    // A typed message's run names its own receipt; any other trigger is not the person's turn.
    || ((live.triggerId || live.triggerDeliveryId) && !isConversationDelivery(live.triggerDelivery))
    || live.continuationOfRunId || live.restartOfRunId || run.resumedByUserId
    || live.delegationInvocationId || live.launchParentRunId
    || (live.principalUserId && live.principalUserId !== asker.userId)
    || (run.batchMessageIds && !run.batchMessageIds.includes(run.messageId)))

export const isManagerSetupTurn = async (ctx: BuiltinToolRuntimeContext, asker: SetupRequester) => {
  const live = await liveRun(ctx)
  return live && !live.ticketWorkId && !live.agent.deletedAt
    && live.agent.systemSlug === ctx.runContext?.agent.systemSlug
    && (live.agent.systemSlug === 'project-manager' || live.agent.systemSlug === 'agent-designer')
    && isSetupTurn(ctx, live, asker)
}

async function verifiedTicket(ctx: BuiltinToolRuntimeContext, run: Awaited<ReturnType<typeof liveRun>>,
  organize = false) {
  if (!run?.ticketWork) return null
  const work = run.ticketWork
  const organizationId = ctx.actorContext.tenant.organizationId
  const teamId = devRunTeam(ctx)
  if ((!organize && (work.status !== 'active' || work.endedAt)) || work.threadId !== run.threadId || work.agentId !== ctx.agentId
    || work.organizationId !== organizationId || !await ctx.prisma.task.count({ where: {
      id: work.taskId, organizationId, projectId: work.projectId,
      ...((work.status !== 'active' || work.endedAt)
        && (work.endedAt || !['parked', 'waiting_machine'].includes(work.status)) ? { status: 'done' } : {}),
      project: { is: { deletedAt: null, ...projectInTeamWhere(teamId, null) } },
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

/**
 * The person's own live setup turn in their DM or a project room they have joined: read authority only,
 * never accepted by the launch or session tools. Ticket runs get null.
 */
async function readSetupTurn(ctx: BuiltinToolRuntimeContext, signal: AbortSignal, requestedProjectId?: string) {
  const { actorContext, agentId, channel, consumedSources, prisma, run } = ctx
  const organizationId = actorContext.tenant.organizationId
  const teamId = resolveRunTeamId(ctx)
  if (!consumedSources || !isConsumedSourceSink(consumedSources) || actorContext.tenant.teamId !== teamId
    || channel.organizationId !== organizationId
    || (actorContext.actionContext.teamId && actorContext.actionContext.teamId !== teamId)) throw setupDenied('selected_team')
  const live = await liveRun(ctx)
  signal.throwIfAborted()
  if (live?.ticketWorkId) return null
  if (!live || live.agent.deletedAt || live.agent.teamId !== teamId || live.agent.agentKind !== 'shared'
    || live.agent.parentAgentId || live.agent.systemManaged || live.agent.systemSlug) throw denied()
  const asker = liveRequesterOf(consumedSources, actorContext)
  if (!asker || !isSetupTurn(ctx, live, asker)) throw setupDenied('live_turn')
  const { userId } = asker
  const facts = await loadProjectOperatorFacts(prisma, {
    actorId: userId, actorType: actorContext.actor.actorType, agentId, channelId: channel.id, organizationId,
    batchMessageIds: [run.messageId, ...live.drainedMessageIds, ...(run.batchMessageIds ?? [])],
    effectiveUserId: actorContext.actionContext.effectiveUserId, interactive: run.interactive === true,
    messageId: run.messageId, purpose: actorContext.actionContext.purpose, resumedByUserId: run.resumedByUserId,
    runId: run.id, threadId: run.threadId,
  })
  signal.throwIfAborted()
  if (requesterTurnRefusal(facts)) throw setupDenied('live_turn')
  const privateChat = Boolean(facts.channel?.dmKey)
  const projectId = requestedProjectId ?? (privateChat ? null : facts.channel?.projectId ?? null)
  if (!privateChat && (!projectId || facts.channel?.projectId !== projectId)) throw setupDenied('project_access')
  const member = await resolveLiveActingMember(ctx)
  signal.throwIfAborted()
  if (member.userId !== userId || member.teamId !== teamId) throw setupDenied('selected_team')
  if (!member.uoaMembershipVerified && !await prisma.teamMember.count({ where: { teamId, userId } })) {
    throw setupDenied('team_membership')
  }
  signal.throwIfAborted()
  if (projectId) {
    if (!await prisma.project.count({ where: { id: projectId, organizationId,
      ...projectInTeamWhere(teamId, member.userId),
        channelRoot: false, archivedAt: null, deletedAt: null } })) throw setupDenied('project_access')
    signal.throwIfAborted()
    if (await resolveProjectAccess(prisma, member, projectId) !== 'full') throw setupDenied('project_access')
    signal.throwIfAborted()
  }
  if (!await prisma.thread.count({ where: { id: run.threadId, channelId: channel.id, channel: {
      organizationId, ...channelInTeamWhere(teamId, member.userId), ...(facts.channel?.dmKey ? {
        dmKey: sharedAgentDmKey({ organizationId, teamId, userId, agentId }),
        members: { some: { userId }, every: { userId } }, agentBindings: { every: { agentId } },
      } : { members: { some: { userId } } }),
    } } })) throw setupDenied('live_turn')
  signal.throwIfAborted()
  return { organizationId, teamId, projectId, member, privateChat }
}

export async function authorizeSetupTurn(ctx: BuiltinToolRuntimeContext, signal: AbortSignal, projectId?: string) {
  if (!projectId) throw setupDenied('project_access')
  const access = await readSetupTurn(ctx, signal, projectId)
  return access ? { ...access, projectId } : null
}

/** A setup turn whose requester still has Dev access and is not a supervised member. */
export async function authorizeDevReadiness(ctx: BuiltinToolRuntimeContext, signal: AbortSignal, projectId?: string) {
  const access = await readSetupTurn(ctx, signal, projectId)
  if (!access) return null
  const { organizationId, teamId, member: { userId } } = access
  const [canUseDev, supervision] = await Promise.all([
    memberCanUseTeamSection(ctx.prisma, teamId, userId, 'dev'),
    readMemberSupervision(ctx.prisma, { organizationId, teamId, userId }),
  ])
  signal.throwIfAborted()
  if (!canUseDev) throw setupDenied('dev_section')
  if (supervision) throw setupDenied('supervision')
  return access
}

export function stampDevSetupDisclosure(ctx: BuiltinToolRuntimeContext,
  access: NonNullable<Awaited<ReturnType<typeof authorizeDevReadiness>>>, discloseRequester: boolean) {
  const sink = ctx.consumedSources!.assembled()
  sink.add({ scopeType: DEV_SECTION_SCOPE, scopeId: access.teamId })
  if (discloseRequester) sink.add({ scopeType: 'user', scopeId: access.member.userId })
  if (access.projectId) sink.add({ scopeType: 'project', scopeId: access.projectId })
  sink.addHostOutputScope(launchConversationScope(ctx.channel.id))
}

export async function devReadinessEnvironments(ctx: BuiltinToolRuntimeContext,
  access: NonNullable<Awaited<ReturnType<typeof authorizeDevReadiness>>>, signal: AbortSignal, environmentId?: string) {
  const { organizationId, teamId, member } = access
  const { prisma, agentId } = ctx
  const scope = { organizationId, teamId, ...(environmentId ? { id: environmentId } : {}) }
  const ownerScope = { organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user' as const,
    scopeId: member.userId, installedBy: member.userId }
  const candidates = await prisma.mcpServerInstance.findMany({ where: {
    ...ownerScope, toolRegistryEntries: { some: { grants: { some: { agentId, roleId: null } } } },
  }, select: { id: true } })
  signal.throwIfAborted()
  const granted: string[] = []
  for (const { id } of candidates) {
    if ((await devThreadGrantees(prisma, id, organizationId)).includes(agentId)) granted.push(id)
    signal.throwIfAborted()
  }
  const rows = await prisma.devEnvironment.findMany({ where: { ...scope, instanceId: { in: granted } },
    take: environmentId ? 1 : 9, orderBy: { id: 'asc' } })
  signal.throwIfAborted()
  // Classify only the requester's registration in this team. A supplied ID
  // from another team has the same answer as an unknown or retired ID.
  const ownsRegistration = rows.length || await prisma.devEnvironment.count({ where: {
    ...scope, instanceId: { in: (await prisma.mcpServerInstance.findMany({
      where: ownerScope, select: { id: true },
    })).map(instance => instance.id) },
  } })
  signal.throwIfAborted()
  const environments = []
  for (const env of rows.slice(0, 8)) {
    if (!env.instanceId || !await allowsExternalTicketLaunch(prisma, access.projectId, env.id, env.machineId)) continue
    // Personal setup reads retain every scope, even in the owner's own conversation.
    stampDevSetupDisclosure(ctx, access, true)
    environments.push({ ...env, instanceId: env.instanceId, ownerId: member.userId })
  }
  return { environments, truncated: rows.length > 8, emptyState: ownsRegistration
    ? 'not_granted' as const : 'no_environment' as const }
}

export async function authorizeDevEnvironment(ctx: BuiltinToolRuntimeContext, environmentId: string,
  taskId?: string, organize = false) {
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
    const work = await verifiedTicket(ctx, run, organize)
    if (!work || (taskId && work.taskId !== taskId)) throw denied()
    projectId = work.projectId
  } else {
    if (organize) throw denied()
    const asker = consumedSources.requester()
    if (ctx.agentKind !== 'personal_assistant' || run.agent.agentKind !== 'personal_assistant' || !run.agent.systemManaged
      || !ctx.run.interactive
      || !asker || asker.userId !== instance.installedBy || asker.messageId !== ctx.run.messageId
      || (run.principalUserId !== null && run.principalUserId !== asker.userId)
      || (run.triggerId !== null && !isConversationDelivery(run.triggerDelivery))
      || run.agent.delegationMode !== 'act_as_requesting_user'
      || (run.agent.ownerUserId !== null && run.agent.ownerUserId !== asker.userId)) throw denied()
    const member = await resolveLiveActingMember(ctx)
    if (member.userId !== asker.userId || member.teamId !== teamId) throw denied()
    if (taskId) {
      const task = await prisma.task.findFirst({ where: { id: taskId, organizationId,
        project: { is: { deletedAt: null, ...projectInTeamWhere(teamId, member.userId) } } },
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
  // The grant lends ticket operations to the project. Only a personal turn reads as the installer.
  if (!run.ticketWorkId) consumedSources.add({ scopeType: 'user', scopeId: instance.installedBy })
  return { env: { ...env, instanceId: env.instanceId }, ownerUserId: run.ticketWorkId ? null : instance.installedBy,
    workId: run.ticketWorkId, triggerId: run.triggerId, organizationId, teamId, projectId }
}

export async function authorizeDevThread(ctx: BuiltinToolRuntimeContext, environmentId: string, taskId: string,
  organize = false) {
  const auth = await authorizeDevEnvironment(ctx, environmentId, taskId, organize)
  if (!auth.projectId) throw denied()
  return { ...auth, projectId: auth.projectId }
}
