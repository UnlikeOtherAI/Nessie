import { checkT3Organize, lockT3PhysicalThread, physicalT3OrganizePolicy, readT3AfterChange, reserveT3GroupCreation,
  retiresT3Thread, t3OrganizeFailureText,
  t3TicketOrganizePolicy, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { applyDevT3Organize, devT3Connection, devT3OrganizeError, readBackDevT3Organize,
  t3ThreadWorking } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema, isT3GroupAction, T3ThreadOrganizeSchema } from '@nessie/schemas'
import { z } from 'zod'
import { authorizeDevThread } from './dev-thread-authority.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const reference = z.object({ sessionId: z.string().uuid(), workUnitId: z.string().uuid().optional() }).passthrough()
const denied = () => new Error('No access to this ticket session.')

export async function runDevThreadOrganize(name: string, raw: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection) {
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
  const { input, failure } = await prisma.$transaction(async tx => {
    await lockT3PhysicalThread(tx, threadId)
    const page = await client.read(threadId, { limit: 1 }, 50, 4_000)
    const all = await physicalT3OrganizePolicy(tx, physical, { lock: true })
    const policy = all.policies.find(candidate => candidate.link.id === link.id)
    if (!policy?.task || policy.link.credentialDigest !== credentialDigest
      || policy.writer && policy.writer.workId !== auth.workId
      || (policy.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
    if (retiresT3Thread(requested) && all.holds.some(hold => hold.link.id !== link.id)) throw denied()
    const refusal = checkT3Organize(requested, policy, t3ThreadWorking(page.thread))
    if (refusal) throw new Error(t3OrganizeFailureText(refusal))
    if (retiresT3Thread(requested) && policy.retired && policy.task.status !== 'done'
      && (!('retire' in requested) || requested.retire !== true)) {
      throw new Error('Set retire to true to retire this superseded session.')
    }
    const refreshed = await authorizeDevThread(ctx, link.environmentId, link.taskId, true)
    if (refreshed.workId !== auth.workId || refreshed.env.instanceId !== auth.env.instanceId
      || !await verifiedDevEnvironmentMachine(tx, auth.env, auth.env.instanceId, executorId)) throw denied()
    const input = await reserveT3GroupCreation(tx, requested, creator, [page.thread.group, ...visible.map(row =>
      DevSessionOrganizeStateSchema.safeParse(row.organizeState).data?.group)])
    return { input, failure: await applyDevT3Organize(client, input, page, policy.link) }
  }, { timeout: 30_000 })
  const result = await readT3AfterChange(prisma, threadId, tx =>
    readBackDevT3Organize(tx, client, input, link, failure))
  if (!result.ok) throw new Error(t3OrganizeFailureText(result))
  return { sessionId, action: requested.action, observedAt: result.observedAt,
    ...(name === 'dev_thread_group' ? { group: result.row.group ?? null } : {}) }
}
