import type { Prisma } from '@prisma/client'
import { filterReadableRunDerivedIds } from '@nessie/runtime'
import { DevSessionOrganizeStateSchema, DevSessionStateSchema } from '@nessie/schemas'
import { canActorEditProjectBoards, loadTaskTicketWork, projectTaskVisibilityFor,
  projectTaskVisibilityWhere } from '@nessie/team-admin'
import { authorizeDevReadiness, devReadinessEnvironments, stampDevSetupDisclosure } from './dev-thread-authority.js'
import { resolveRunLiveEntitlements } from './run-live-authority.js'
import type { WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWorkspace, endedWriter, readWriter, WriterWithdrawn } from './dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Access = NonNullable<Awaited<ReturnType<typeof authorizeDevReadiness>>>

/** Match Dev Work, including run-derived visibility. A public project alone is insufficient. */
export async function readableProjectTickets(ctx: BuiltinToolRuntimeContext, access: Access,
  where: Prisma.TaskWhereInput, signal: AbortSignal) {
  const { organizationId, projectId, member } = access
  if (!projectId) return []
  const visibility = await projectTaskVisibilityFor(ctx.prisma, member)
  signal.throwIfAborted()
  const tasks = await ctx.prisma.task.findMany({
    where: { organizationId, projectId, AND: [projectTaskVisibilityWhere(visibility), where] },
    orderBy: { id: 'asc' }, select: { id: true, runId: true, number: true, status: true },
  })
  signal.throwIfAborted()
  const readable = await filterReadableRunDerivedIds(ctx.prisma, {
    organizationId, sourceActor: member.actorContext, userId: member.userId,
    uoaIdentity: member.actorContext.actionContext.uoaIdentity,
    runIds: tasks.flatMap(task => task.runId ? [task.runId] : []),
  })
  signal.throwIfAborted()
  return tasks.filter(task => !task.runId || readable.has(task.runId))
}

const denied = () => new Error('Project ticket status requires current project, ticket and Dev access.')

/** Only recorded status in an authorized setup turn. Never connects to T3 or returns a session handle. */
export async function projectTicketStatus(ctx: BuiltinToolRuntimeContext, access: Access,
  after: string | undefined, readRoutes: WorkspaceReader, signal: AbortSignal) {
  const { organizationId, teamId, projectId, member } = access
  const { prisma, agentId, resolvedBuiltinToolIds: tools } = ctx
  if (!projectId || !tools?.has('ticket_read') || !tools.has('dev_thread_read')
    || !tools.has('dev_t3_readiness')) throw denied()
  const scope = { organizationId, teamId, projectId, agentId }
  const assignments: Prisma.TaskWhereInput = {
    archivedAt: null, assigneeAgentId: agentId, assigneeUserId: null,
    status: { in: ['assigned', 'in_progress', 'review'] },
  }
  const tasks = await readableProjectTickets(ctx, access,
    { ...assignments, ...(after && { id: { gt: after } }) }, signal)
  const { environments, truncated } = await devReadinessEnvironments(ctx, access, signal)
  if (!environments.length) throw denied()
  const owners = new Map(environments.map(env => [env.id, env.instanceId]))
  const page = tasks.slice(0, 8)
  const liveEntitlements = await resolveRunLiveEntitlements(prisma, {
    organizationId, userId: member.userId, actorContext: ctx.actorContext,
    uoaIdentity: ctx.actorContext.actionContext.uoaIdentity,
  })
  const tickets = []
  let disclosedBoardDetails = false
  for (const task of page) {
    signal.throwIfAborted()
    const taskId = task.id
    const work = await prisma.agentTicketWork.findFirst({ where: { taskId, projectId, organizationId, agentId,
      status: 'active', endedAt: null }, select: { id: true } })
    const ticket = { taskId, number: task.number, status: task.status }
    if (!work) {
      const view = await loadTaskTicketWork(prisma, { taskId, organizationId, teamId, viewerUserId: member.userId,
        isOrganizationAdmin: member.isOrganizationAdmin, liveEntitlements })
      const skip = view.viewerCanEditBoard && view.lastSkip
      const ownRule = skip && await prisma.agentTrigger.count({ where: { id: skip.triggerId,
        type: 'ticket_changed', agentId, scopeProjectId: projectId } })
      const lastSkip = skip && ownRule ? skip.reason : null
      // Report exactly the action offered on this editor's board, independently of
      // any historical skip. Never return trigger IDs, names or start proofs.
      if (view.viewerCanEditBoard) disclosedBoardDetails = true
      tickets.push({ ...ticket, activeWork: false, lastSkip,
        ...(view.viewerCanEditBoard && { runNowOffered: Boolean(view.startableAssignmentTriggers?.length) }) })
      continue
    }
    const rows = await prisma.devTicketWriter.findMany({ where: { ...scope, taskId, workId: work.id,
      source: 't3', sessionId: { not: null } }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 8 })
    const writers = []
    for (const { id } of rows) {
      signal.throwIfAborted()
      const link = await prisma.devThreadLink.findFirst({ where: { ...scope, taskId, id,
        environmentId: { in: [...owners.keys()] } } })
      if (!link?.threadId) continue
      const writer = await readWriter(prisma, id)
      if (!writer || writer.workId !== work.id || writer.taskId !== taskId || writer.agentId !== agentId
        || writer.teamId !== teamId || writer.projectId !== projectId || writer.organizationId !== organizationId
        || (link.fencedAt && !writer.releasedAt) || writer.intent.instanceId !== owners.get(link.environmentId)
        || writer.intent.environmentId !== link.environmentId
        || writer.intent.t3ProjectId !== link.remoteProjectId) continue
      try {
        await endedWriter(prisma, writer, link)
        await currentWorkspace(prisma, writer, link, readRoutes)
      } catch (error) {
        if (error instanceof WriterWithdrawn) continue
        throw error
      }
      const observed = DevSessionOrganizeStateSchema.safeParse(link.organizeState).data
      writers.push({ state: DevSessionStateSchema.parse(link.state), checkedAt: link.lastCheckedAt,
        released: !!writer.releasedAt,
        pullRequest: writer.prNumber, archived: observed?.archived ?? null, settled: observed?.settled ?? null })
    }
    tickets.push({ ...ticket, activeWork: true, writers })
  }
  const live = await authorizeDevReadiness(ctx, signal, projectId)
  if (!live || live.member.userId !== member.userId || live.teamId !== teamId
    || live.projectId !== projectId) throw denied()
  const current = await devReadinessEnvironments(ctx, live, signal)
  if ([...owners].some(([id, instance]) =>
    !current.environments.some(e => e.id === id && e.instanceId === instance))) throw denied()
  const visible = await readableProjectTickets(ctx, live, { ...assignments, id: { in: page.map(t => t.id) } }, signal)
  if (visible.length !== page.length) throw denied()
  // A public project can remain readable after the requester loses the right to edit its board.
  if (disclosedBoardDetails && !await canActorEditProjectBoards(prisma, live.member.actorContext, projectId)) {
    throw denied()
  }
  signal.throwIfAborted()
  stampDevSetupDisclosure(ctx, live, true)
  return { state: 'ticket_status', projectId, statusOnly: true, tickets, environmentsTruncated: truncated,
    ...(tasks.length > page.length ? { after: page.at(-1)!.id } : {}),
    notice: 'Each listed writer has a ticket repository route even if the board has no connected source. '
      + 'This snapshot covers up to eight recent visible writers per active assignment. Absence proves nothing. '
      + 'Verify live activity, reviews, merges and every settlement in the owning ticket run. '
      + 'lastSkip is historical. Suggest Run now only when runNowOffered is true for the requesting editor. '
      + 'If false, check the ticket type and current assignment rules. Do not reclassify work to force a start.' }
}
