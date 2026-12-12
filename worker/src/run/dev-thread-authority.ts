import { projectInTeamWhere } from '@nessie/db'
import { devThreadGrantees, DEV_T3_CATALOG_ID } from '@nessie/mcp-manage'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { canUserReadRunDerivedRecord, privateTicketOwnerGrantForActor,
  resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import { projectTaskVisibilityFor, projectTaskVisibilityWhere } from '@nessie/team-admin'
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

export async function authorizeDevEnvironment(ctx: BuiltinToolRuntimeContext, environmentId: string, taskId?: string) {
  const { prisma, agentId, consumedSources } = ctx
  if (!consumedSources || !isConsumedSourceSink(consumedSources)) throw denied()
  const teamId = devRunTeam(ctx)
  const organizationId = ctx.actorContext.tenant.organizationId
  const env = await prisma.devEnvironment.findFirst({ where: { id: environmentId, organizationId, teamId } })
  if (!env?.instanceId) throw denied()
  const [instance, run, granted] = await Promise.all([
    prisma.mcpServerInstance.findFirst({ where: { id: env.instanceId, organizationId, scopeType: 'user',
      catalogEntryId: DEV_T3_CATALOG_ID } }),
    liveRun(ctx),
    devThreadGrantees(prisma, env.instanceId, organizationId),
  ])
  if (!instance || instance.installedBy !== instance.scopeId || !run || !granted.includes(agentId)) throw denied()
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
