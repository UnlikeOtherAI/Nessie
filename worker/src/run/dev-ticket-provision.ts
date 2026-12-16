import { hashJsonValue } from './tool-util.js'
import type { PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere, ticketWriterFence } from '@nessie/executor-manage'
import { devThreadGrantees } from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { authorizeDevThread } from './dev-thread-authority.js'

const input = z.object({
  environmentId: z.string().uuid(), taskId: z.string().uuid(), machineId: z.string().uuid(),
  operation: z.enum(['install_dependency', 'install_sdk', 'provision_machine']),
  component: z.string().regex(/^[a-zA-Z0-9@][a-zA-Z0-9_+./@-]{0,99}$/),
  version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_+.-]{0,49}$/),
}).strict()

export async function provisionOwner(db: PrismaClient, actor: AuthorizedActionContext, agentId: string, args: unknown) {
  const target = input.parse(args)
  const workId = actor.actionContext.ticketWorkId
  const fence = workId && await ticketWriterFence(db, workId)
  if (!fence || fence.agentId !== agentId || fence.taskId !== target.taskId || fence.teamId !== actor.tenant.teamId
    || fence.organizationId !== actor.tenant.organizationId) throw new Error('Ticket setup unavailable.')
  const { organizationId, teamId } = fence
  const env = await db.devEnvironment.findFirst({ where: { id: target.environmentId, teamId, organizationId,
    machineId: target.machineId } })
  const machine = await db.executor.findFirst({ where: { id: target.machineId, organizationId,
    AND: [await executorInSelectedTeamWhere(db, { organizationId, teamId })], removedAt: null, status: { notIn: ['revoked', 'pending_pairing'] } },
    select: { pairingOwnerUserId: true, label: true } })
  if (!env?.instanceId || !machine?.pairingOwnerUserId
    || !(await devThreadGrantees(db, env.instanceId, organizationId)).includes(agentId)) {
    throw new Error('No authorised Computer owner for this setup.')
  }
  return { target, owner: machine.pairingOwnerUserId, label: machine.label, teamId, organizationId }
}

/** A one-time decision for the operator. This interface never accepts a shell command
 * and does not change the installed inventory. The next launch needs fresh inventory. */
export async function provisionDecision(ctx: BuiltinToolRuntimeContext, args: unknown) {
  const { approvalId, ...target } = input.extend({ approvalId: z.string().uuid() }).parse(args)
  await authorizeDevThread(ctx, target.environmentId, target.taskId)
  const { owner, teamId, organizationId } = await provisionOwner(ctx.prisma, ctx.actorContext, ctx.agentId, target)
  if (!await ctx.prisma.approvalRequest.count({ where: { id: approvalId, organizationId, teamId, status: 'approved',
    argsHash: hashJsonValue(target), agentId: ctx.agentId, requiredApproverUserId: owner, toolName: 'dev_thread_provision' } })) {
    throw new Error('Computer owner approval required.')
  }
  return { state: 'awaiting_operator_setup', target, approvalId }
}
