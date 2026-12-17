import { checkT3Organize, retiresT3Thread, t3OrganizeFailureText, t3TicketOrganizePolicy,
  verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { changeDevT3Thread, devT3Connection, t3ThreadWorking } from '@nessie/mcp-manage'
import { isT3GroupAction, T3ThreadOrganizeSchema } from '@nessie/schemas'
import { z } from 'zod'
import { authorizeDevThread } from './dev-thread-authority.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const reference = z.object({ sessionId: z.string().uuid(), workUnitId: z.string().uuid().optional() }).passthrough()
const denied = () => new Error('No access to this ticket session.')

export async function runDevThreadOrganize(name: string, raw: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection) {
  const { sessionId, workUnitId, ...args } = reference.parse(raw)
  const input = T3ThreadOrganizeSchema.parse(args)
  if (isT3GroupAction(input.action) !== (name === 'dev_thread_group')) throw denied()
  const { prisma, mcpSecrets } = ctx
  const { organizationId, teamId } = ctx.actorContext.tenant
  if (!mcpSecrets || !teamId) throw denied()
  const link = await prisma.devThreadLink.findFirst({ where: { id: sessionId, organizationId, teamId } })
  if (!link?.threadId) throw denied()
  const auth = await authorizeDevThread(ctx, link.environmentId, link.taskId, true)
  if (!auth.workId || auth.teamId !== teamId || auth.projectId !== link.projectId || link.agentId !== ctx.agentId
    || !auth.env.machineId
    || !await verifiedDevEnvironmentMachine(prisma, auth.env, auth.env.instanceId, auth.env.machineId)
    || !await prisma.run.count({ where: { id: link.runId, agentId: ctx.agentId, ticketWorkId: auth.workId } })) {
    throw denied()
  }

  const before = await t3TicketOrganizePolicy(prisma, link)
  if (!before.task || before.writer && before.writer.workId !== auth.workId
    || (before.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
  const preflight = checkT3Organize(input, before, false)
  if (preflight) throw new Error(t3OrganizeFailureText(preflight))
  const { client, credentialDigest } = await connect(
    prisma, mcpSecrets.resolver, organizationId, auth.env.instanceId, auth.triggerId,
  )
  if (credentialDigest !== link.credentialDigest) throw denied()
  const page = await client.read(link.threadId, { limit: 1 }, 50)
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${link.taskId}::uuid FOR SHARE`
    await tx.$queryRaw`SELECT id FROM dev_ticket_writers WHERE id = ${link.id}::uuid FOR SHARE`
    const current = await tx.devThreadLink.findFirst({ where: { id: link.id, teamId, organizationId,
      threadId: link.threadId, environmentId: auth.env.id, credentialDigest } })
    if (!current || page.thread.projectId !== current.remoteProjectId) throw denied()
    const policy = await t3TicketOrganizePolicy(tx, current)
    if (!policy.task || policy.writer && policy.writer.workId !== auth.workId
      || (policy.writer?.workUnitId ?? undefined) !== workUnitId) throw denied()
    const refusal = checkT3Organize(input, policy, t3ThreadWorking(page.thread))
    if (refusal) return refusal
    // Authorize automatic retirement only for a withdrawn or released writer of this work.
    if (retiresT3Thread(input) && policy.retired && policy.task.status !== 'done'
      && (!('retire' in input) || input.retire !== true)) {
      throw new Error('Set retire to true to retire this superseded session.')
    }
    const refreshed = await authorizeDevThread(ctx, current.environmentId, current.taskId, true)
    if (refreshed.workId !== auth.workId || refreshed.env.instanceId !== auth.env.instanceId
      || !await verifiedDevEnvironmentMachine(tx, auth.env, auth.env.instanceId, auth.env.machineId!)) throw denied()
    return changeDevT3Thread(tx, client, input, page, current)
  }, { timeout: 45_000 })
  if (!result.ok) throw new Error(t3OrganizeFailureText(result))
  return { sessionId, action: input.action, observedAt: result.observedAt }
}
