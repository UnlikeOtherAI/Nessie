import { checkT3Organize, lockT3PhysicalThread, physicalT3OrganizePolicy, readT3AfterChange, reserveT3GroupCreation,
  retiresT3Thread, t3OrganizeFailureText,
  t3TicketOrganizePolicy, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, devT3Connection, devT3OrganizeError, readBackDevT3Organize,
  t3TurnBusy } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, isT3GroupAction, T3ThreadOrganizeSchema, type T3ThreadOrganize,
  type T3ThreadOrganizeError } from '@nessie/schemas'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { z } from 'zod'
import { chooseProjectGroup, groupsUnavailable, joinProjectGroup, noteGroupsUnavailable, projectT3Group,
  t3GroupStateOf } from './dev-project-group.js'
import { archiveAuthority } from './dev-ticket-archive.js'
import { settleArchived } from './dev-ticket-archive-retirement.js'
import { pendingRun } from './dev-ticket-import-proof.js'
import { publisher } from './dev-ticket-pull-request.js'
import { ticketWorkspaces, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWorkspace, readWriter, type TicketWriter } from './dev-ticket-writer.js'
import { clearProvenStalePendingPage } from './dev-ticket-stale-pending.js'
import { authorizeDevThread, mayGroupDevThreads } from './dev-thread-authority.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const reference = z.object({ sessionId: z.string().uuid(), workUnitId: z.string().uuid().optional() }).passthrough()
const denied = () => new Error('No access to this ticket session.')
const closed = () => new Error('Only an open session joins the group of its project.')
// The group is chosen under the lock. Until then this passes the same checks as any other change of group.
const projectAction = z.object({ action: z.literal('project') }).strict()
  .transform((): T3ThreadOrganize => ({ action: 'create_group', name: 'Project' }))

const crossWorkspace = (a: TicketWriter, b: TicketWriter) => a.machineId !== b.machineId
  || a.intent.environmentId !== b.intent.environmentId || a.intent.policy !== b.intent.policy

// Every operation on a released writer must still have authority. This also
// covers group changes and a ticket that reached Done between observations.
async function releasedPermission(db: Prisma.TransactionClient, link: DevThreadLink,
  policy: Awaited<ReturnType<typeof t3TicketOrganizePolicy>>, requested: z.infer<typeof T3ThreadOrganizeSchema>) {
  if (!policy.writer?.releasedAt || policy.writer.workUnitId) return
  const retired = await readWriter(db, link.id)
  if (!retired?.releasedAt || retired.workId !== policy.writer.workId || retired.workUnitId) throw denied()
  const archive = await archiveAuthority(db, retired, link)
  if ((archive.archiveOnly || retired.intent.archiveRetirement)
    && (requested.action !== 'settle' || requested.retire !== true || !policy.retired
      || policy.task?.status === 'done' || archive.awaitingAnswer)) throw denied()
  return { ...archive, retired }
}

export async function runDevThreadOrganize(name: string, raw: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(ctx.prisma), host = publisher) {
  const { sessionId, workUnitId, ...args } = reference.parse(raw)
  const project = name === 'dev_thread_group' && args.action === 'project'
  const requested = project ? projectAction.parse(args) : T3ThreadOrganizeSchema.parse(args)
  if (isT3GroupAction(requested.action) !== (name === 'dev_thread_group')) throw denied()
  if (requested.action === 'snooze' && Date.parse(requested.snoozedUntil) <= Date.now()) {
    throw new Error('snoozedUntil must be in the future.')
  }
  const { prisma, mcpSecrets } = ctx
  const { organizationId, teamId } = ctx.actorContext.tenant
  if (!mcpSecrets || !teamId) throw denied()
  const scope = { organizationId, teamId }
  const link = await prisma.devThreadLink.findFirst({ where: { id: sessionId, ...scope } })
  if (!link?.threadId) throw denied()
  const auth = await authorizeDevThread(ctx, link.environmentId, link.taskId, true)
  const executorId = auth.env.machineId
  if (!auth.workId || auth.teamId !== teamId || auth.projectId !== link.projectId || link.agentId !== ctx.agentId
    || !executorId || !await verifiedDevEnvironmentMachine(prisma, auth.env, auth.env.instanceId, executorId)
    || !await prisma.run.count({ where: { id: link.runId, agentId: ctx.agentId, ticketWorkId: auth.workId } })) {
    throw denied()
  }
  const before = await t3TicketOrganizePolicy(prisma, link)
  if (!before.task || before.writer && before.writer.workId !== auth.workId) throw denied()
  if (before.writer?.workUnitId && !workUnitId) throw new Error('workUnitId is required for this ticket session.')
  if ((before.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
  if (project && before.retired) throw closed()
  const preflight = checkT3Organize(requested, before, false)
  if (preflight) throw new Error(t3OrganizeFailureText(preflight))
  const archive = await releasedPermission(prisma, link, before, requested)
  const { client, credentialDigest } = await connect(
    prisma, mcpSecrets.resolver, organizationId, auth.env.instanceId, auth.triggerId,
  )
  if (credentialDigest !== link.credentialDigest) throw denied()
  const threadId = link.threadId
  const env = await prisma.devEnvironment.findUnique({ where: { id: auth.env.id } })
  const physical = { executorId, environmentId: env?.remoteEnvironmentId,
    registrationId: auth.env.id, threadId: link.threadId }
  const visible = requested.action === 'create_group' && !project ? await prisma.devThreadLink.findMany({ where: {
    ...scope, taskId: link.taskId, projectId: link.projectId, agentId: ctx.agentId,
  }, select: { organizeState: true } }) : []
  const owner = ctx.actorContext.actionContext.effectiveUserId ?? ctx.actorContext.actor.actorId
  const creator = [organizationId, teamId, owner, ctx.agentId, link.taskId]
  const unavailable = (code: T3ThreadOrganizeError) => ({ sessionId, action: 'project' as const, outcome: code,
    group: null, notice: t3OrganizeFailureText({ ok: false, code }) })
  try { await client.prepareOrganize(requested) } catch (error) {
    const code = devT3OrganizeError(error)
    if (!project || !groupsUnavailable(code)) throw new Error(t3OrganizeFailureText({ ok: false, code }))
    await noteGroupsUnavailable(prisma, link)
    return unavailable(code)
  }
  // Recovery for an archived predecessor is an explicit decision by the
  // ticket agent. A newer writer cannot make a different physical thread safe.
  // Read the host before locking, then compare the exact T3 snapshot again.
  const settlingOld = requested.action === 'settle' && before.retired && before.writer?.releasedAt
    && !workUnitId && before.task.status !== 'done'
  const rawPrior = settlingOld ? await client.read(threadId, { limit: 1 }, 50, 4_000) : null
  const prior = rawPrior && archive ? await clearProvenStalePendingPage(prisma, client, archive.retired, rawPrior)
    : rawPrior
  const cleanup = prior && archive && (archive.archiveOnly || prior.thread.archived
    || archive.retired.intent.archiveRetirement
    || DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.archived)
  const locked = async (tx: Prisma.TransactionClient) => {
    await lockT3PhysicalThread(tx, threadId)
    const all = await physicalT3OrganizePolicy(tx, physical, { lock: true })
    const policy = all.policies.find(candidate => candidate.link.id === link.id)
    if (!policy?.task || policy.link.credentialDigest !== credentialDigest
      || policy.link.threadId !== threadId || policy.link.environmentId !== link.environmentId
      || policy.link.remoteProjectId !== link.remoteProjectId || policy.link.runId !== link.runId
      || policy.writer && policy.writer.workId !== auth.workId
      || (policy.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
    if (retiresT3Thread(requested) && all.holds.some(hold => hold.link.id !== link.id)) throw denied()
    const checked = await releasedPermission(tx, policy.link, policy, requested)
    if (archive?.writer.id !== checked?.writer.id || archive?.archiveOnly !== checked?.archiveOnly
      || archive?.retired.lastRunId !== checked?.retired.lastRunId
      || (archive && before.task?.status !== policy.task.status)) throw denied()
    if (retiresT3Thread(requested) && policy.retired && policy.task.status !== 'done'
      && (!('retire' in requested) || requested.retire !== true)) {
      throw new Error('Set retire to true to retire this superseded session.')
    }
    if (cleanup) {
      if (!checked || !policy.retired || policy.task.status === 'done' || checked.awaitingAnswer) throw denied()
      await currentWorkspace(tx, checked.writer, checked.link, routes)
      if (crossWorkspace(checked.writer, checked.retired)) {
        await currentWorkspace(tx, checked.retired, policy.link, routes, { allowGrantRotation: true })
      }
    }
    const refreshed = await authorizeDevThread(ctx, link.environmentId, link.taskId, true)
    if (refreshed.workId !== auth.workId || refreshed.env.instanceId !== auth.env.instanceId
      || !await verifiedDevEnvironmentMachine(tx, auth.env, auth.env.instanceId, executorId)) throw denied()
    // A turn can arrive while we wait for the locks or the grant checks.
    const rawPage = await client.read(threadId, { limit: 1 }, 50, 4_000)
    if (rawPage.thread.threadId !== threadId || rawPage.thread.projectId !== link.remoteProjectId) throw denied()
    if (!cleanup && settlingOld && (rawPage.thread.archived || checked?.retired.intent.archiveRetirement)) {
      throw denied()
    }
    const busyWriter = checked?.retired
      ?? (rawPage.thread.pendingRequestCount > 0 && policy.writer ? await readWriter(tx, link.id) : null)
    const page = busyWriter ? await clearProvenStalePendingPage(tx, client, busyWriter, rawPage) : rawPage
    const refusal = checkT3Organize(requested, policy, t3TurnBusy(page.thread) || pendingRun(page))
    if (refusal) throw new Error(t3OrganizeFailureText(refusal))
    return { page, policy, checked, links: all.links }
  }
  if (cleanup && archive && prior) {
    if (requested.action !== 'settle' || !requested.retire) throw denied()
    const route = await currentWorkspace(prisma, archive.writer, archive.link, routes)
    if (crossWorkspace(archive.writer, archive.retired)) {
      await currentWorkspace(prisma, archive.retired, link, routes, { allowGrantRotation: true })
    }
    return settleArchived(prisma, client, { ...archive, link, page: prior }, await host(route), async tx => {
      const { page, policy, checked } = await locked(tx)
      if (!checked) throw denied()
      return { ...checked, link: policy.link, page }
    })
  }
  const { input, failure, placed } = await prisma.$transaction(async tx => {
    const { policy, page, links } = await locked(tx)
    if (project) {
      if (policy.retired || page.thread.settled || page.thread.archived) throw closed()
      const chosen = await chooseProjectGroup(tx, policy.link, links, page.thread)
      const group = chosen.state.choice === 'grouped' ? chosen.state.group : null
      return { placed: { outcome: chosen.outcome, group }, input: chosen.input,
        failure: await joinProjectGroup(tx, client, policy.link, page, chosen) }
    }
    const input = await reserveT3GroupCreation(tx, requested, creator, [page.thread.group, ...visible.map(row =>
      DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group),
    // Asking for a group with the project's name means the project's group, not a second one that looks the same.
    ...(requested.action === 'create_group' ? [await projectT3Group(tx, link)] : [])])
    return { placed: {}, input, failure: await applyDevT3Organize(client, input, page, policy.link) }
  }, { timeout: 30_000 })
  if (!input) return { sessionId, action: 'project' as const, ...placed }
  // T3 Code lists the group tool also to a connection that may not use it, or not on this thread.
  if (project && failure && groupsUnavailable(failure)) return unavailable(failure)
  const result = await readT3AfterChange(prisma, threadId, tx =>
    readBackDevT3Organize(tx, client, input, link, failure ?? null, undefined, async next => {
      const readbackWriter = next.thread.pendingRequestCount > 0 && before.writer ? await readWriter(tx, link.id) : null
      return readbackWriter ? clearProvenStalePendingPage(tx, client, readbackWriter, next) : next
    }))
  if (!result.ok) throw new Error(t3OrganizeFailureText(result))
  if (requested.action === 'settle' && !result.row.settled) {
    throw new Error('No T3 settlement receipt yet. Read this session again before retrying.')
  }
  return { sessionId, action: project ? 'project' as const : requested.action, observedAt: result.observedAt,
    ...(requested.action === 'settle' ? { settled: true } : {}), ...placed,
    ...(name === 'dev_thread_group' ? { group: result.row.group ?? null } : {}) }
}

/** A started or moved session joins its project's group by default. The session already runs, so a failure here only
 * shows in the result. */
export async function withProjectGroup<T>(result: T, ctx: BuiltinToolRuntimeContext, connect: typeof devT3Connection,
  routes: WorkspaceReader, host: typeof publisher) {
  const { sessionId } = reference.partial().safeParse(result).data ?? {}
  if (!sessionId || !mayGroupDevThreads(ctx.resolvedBuiltinToolIds)) return result
  const link = await ctx.prisma.devThreadLink.findUnique({ where: { id: sessionId } })
  if (!link?.threadId) return result
  const known = t3GroupStateOf(link)
  if (known?.choice === 'none') return { ...result, projectGroup: 'opted_out' }
  if (known?.choice === 'grouped' && !known.wake) {
    return { ...result, projectGroup: known.project ? 'grouped' : 'kept' }
  }
  const writer = await ctx.prisma.devTicketWriter.findUnique({ where: { id: sessionId }, select: { workUnitId: true } })
  const projectGroup = await runDevThreadOrganize('dev_thread_group', { sessionId, action: 'project',
    ...(writer?.workUnitId ? { workUnitId: writer.workUnitId } : {}) }, ctx, connect, routes, host)
    .then(grouped => 'outcome' in grouped ? grouped.outcome : 'unconfirmed', () => 'unconfirmed')
  return { ...result, projectGroup }
}
