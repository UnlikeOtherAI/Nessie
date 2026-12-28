import { checkT3Organize, lockT3PhysicalThread, physicalT3OrganizePolicy, readT3AfterChange, reserveT3GroupCreation,
  retiresT3Thread, t3OrganizeFailureText,
  t3TicketOrganizePolicy, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, devT3Connection, devT3OrganizeError, readBackDevT3Organize,
  t3TurnBusy } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, isT3GroupAction, T3ThreadOrganizeSchema } from '@nessie/schemas'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { z } from 'zod'
import { supersededSession } from '../control/ticket-session-bindings.js'
import { archiveAuthority } from './dev-ticket-archive.js'
import { identity, pendingRun, pullLinks } from './dev-ticket-import-proof.js'
import { verifyRetiredPulls } from './dev-ticket-linked-pulls.js'
import { publisher } from './dev-ticket-pull-request.js'
import { canRecordMerge } from './dev-ticket-record-merge.js'
import { ticketWorkspaces, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWorkspace, readWriter } from './dev-ticket-writer.js'
import { authorizeDevThread } from './dev-thread-authority.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const reference = z.object({ sessionId: z.string().uuid(), workUnitId: z.string().uuid().optional() }).passthrough()
const denied = () => new Error('No access to this ticket session.')

// Every operation on a released writer must still have authority. This also
// covers group changes and a ticket that reached Done between observations.
async function releasedPermission(db: Prisma.TransactionClient, link: DevThreadLink,
  policy: Awaited<ReturnType<typeof t3TicketOrganizePolicy>>, requested: z.infer<typeof T3ThreadOrganizeSchema>) {
  if (!policy.writer?.releasedAt || policy.writer.workUnitId) return
  const retired = await readWriter(db, link.id)
  if (!retired?.releasedAt || retired.workId !== policy.writer.workId || retired.workUnitId) throw denied()
  const archive = await archiveAuthority(db, retired, link)
  if (archive.archiveOnly && (requested.action !== 'settle' || requested.retire !== true
    || !policy.retired || policy.task?.status === 'done' || archive.awaitingAnswer)) throw denied()
  return { ...archive, retired }
}

export async function runDevThreadOrganize(name: string, raw: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(ctx.prisma), host = publisher) {
  const { sessionId, workUnitId, ...args } = reference.parse(raw)
  const requested = T3ThreadOrganizeSchema.parse(args)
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
  const visible = requested.action === 'create_group' ? await prisma.devThreadLink.findMany({ where: {
    ...scope, taskId: link.taskId, projectId: link.projectId, agentId: ctx.agentId,
  }, select: { organizeState: true } }) : []
  const owner = ctx.actorContext.actionContext.effectiveUserId ?? ctx.actorContext.actor.actorId
  const creator = [organizationId, teamId, owner, ctx.agentId, link.taskId]
  try { await client.prepareOrganize(requested) }
  catch (error) { throw new Error(t3OrganizeFailureText({ ok: false, code: devT3OrganizeError(error) })) }
  // Recovery for an archived predecessor is an explicit decision by the
  // ticket agent. A newer writer cannot make a different physical thread safe.
  // Read the host before locking, then compare the exact T3 snapshot again.
  const settlingOld = requested.action === 'settle' && before.retired && before.writer?.releasedAt
    && !workUnitId && before.task.status !== 'done'
  const prior = settlingOld ? await client.read(threadId, { limit: 1 }, 50, 4_000) : null
  if (archive?.archiveOnly && (!prior?.thread.archived || prior.thread.latestRunId !== archive.retired.lastRunId
    || prior.thread.movedTo || prior.thread.snoozed || prior.thread.readOnly)) throw denied()
  if (prior?.thread.archived) {
    const writer = archive?.retired
    if (!writer || writer.workId !== auth.workId || writer.prNumber || writer.pendingTurn || writer.publication
      || writer.intent.importWatch || !writer.lastRunId || writer.lastRunId !== prior.thread.latestRunId
      || prior.thread.threadId !== threadId || prior.thread.projectId !== link.remoteProjectId
      || prior.thread.movedTo || prior.thread.snoozed || prior.thread.readOnly
      || pendingRun(prior) || t3TurnBusy(prior.thread) || !await supersededSession(prisma, sessionId)
      || !await canRecordMerge(prisma, writer)) throw denied()
    if (!archive) throw denied()
    const route = await currentWorkspace(prisma, archive.writer, archive.link, routes)
    await verifyRetiredPulls(writer, prior.thread.pullRequests ?? [], await host(route))
  }
  const { input, failure } = await prisma.$transaction(async tx => {
    await lockT3PhysicalThread(tx, threadId)
    const page = await client.read(threadId, { limit: 1 }, 50, 4_000)
    const all = await physicalT3OrganizePolicy(tx, physical, { lock: true })
    const policy = all.policies.find(candidate => candidate.link.id === link.id)
    if (!policy?.task || policy.link.credentialDigest !== credentialDigest
      || policy.link.threadId !== threadId || policy.link.environmentId !== link.environmentId
      || policy.link.remoteProjectId !== link.remoteProjectId || policy.link.runId !== link.runId
      || policy.writer && policy.writer.workId !== auth.workId
      || (policy.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
    if (retiresT3Thread(requested) && all.holds.some(hold => hold.link.id !== link.id)) throw denied()
    if (page.thread.threadId !== threadId || page.thread.projectId !== link.remoteProjectId) throw denied()
    const refusal = checkT3Organize(requested, policy, t3TurnBusy(page.thread) || pendingRun(page))
    if (refusal) throw new Error(t3OrganizeFailureText(refusal))
    const checked = await releasedPermission(tx, policy.link, policy, requested)
    if (archive?.writer.id !== checked?.writer.id || archive?.archiveOnly !== checked?.archiveOnly
      || archive?.retired.lastRunId !== checked?.retired.lastRunId
      || (archive && before.task?.status !== policy.task.status)) throw denied()
    if (retiresT3Thread(requested) && policy.retired && policy.task.status !== 'done'
      && (!('retire' in requested) || requested.retire !== true)) {
      throw new Error('Set retire to true to retire this superseded session.')
    }
    const settlingArchive = requested.action === 'settle' && checked && policy.retired
      && policy.task.status !== 'done' && (page.thread.archived || prior?.thread.archived)
    if (settlingArchive) {
      const writer = checked.retired
      if (!prior?.thread.archived || !page.thread.archived || page.thread.snoozed
        || prior.thread.settled !== page.thread.settled
        || page.thread.movedTo || page.thread.readOnly || identity(prior.thread) !== identity(page.thread)
        || pullLinks(prior.thread) !== pullLinks(page.thread) || writer.lastRunId !== page.thread.latestRunId
        || writer.prNumber || writer.pendingTurn || writer.publication || writer.intent.importWatch
        || !await supersededSession(tx, sessionId) || !await canRecordMerge(tx, writer)) throw denied()
      await currentWorkspace(tx, checked.writer, checked.link, routes)
    }
    const refreshed = await authorizeDevThread(ctx, link.environmentId, link.taskId, true)
    if (refreshed.workId !== auth.workId || refreshed.env.instanceId !== auth.env.instanceId
      || !await verifiedDevEnvironmentMachine(tx, auth.env, auth.env.instanceId, executorId)) throw denied()
    if (settlingArchive && page.thread.settled) return { input: requested, failure: null }
    const input = await reserveT3GroupCreation(tx, requested, creator, [page.thread.group, ...visible.map(row =>
      DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group)])
    return { input, failure: await applyDevT3Organize(client, input, page, policy.link) }
  }, { timeout: 30_000 })
  const result = await readT3AfterChange(prisma, threadId, tx =>
    readBackDevT3Organize(tx, client, input, link, failure))
  if (!result.ok) throw new Error(t3OrganizeFailureText(result))
  if (requested.action === 'settle' && !result.row.settled) {
    throw new Error('No T3 settlement receipt yet. Read this session again before retrying.')
  }
  return { sessionId, action: requested.action, observedAt: result.observedAt,
    ...(requested.action === 'settle' ? { settled: true } : {}),
    ...(name === 'dev_thread_group' ? { group: result.row.group ?? null } : {}) }
}
