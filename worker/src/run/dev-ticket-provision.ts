import { hashJsonValue } from './tool-util.js'
import type { PrismaClient } from '@prisma/client'
import { executorInSelectedTeamWhere, ticketWriterFence } from '@nessie/executor-manage'
import { devThreadGrantees } from '@nessie/mcp-manage'
import { isPersonAuthoredMessageMetadata, type AuthorizedActionContext } from '@nessie/schemas'
import { channelInTeamWhere, memberCanUseTeamSection } from '@nessie/db'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { authorizeDevThread } from './dev-thread-authority.js'

const input = z.object({
  environmentId: z.string().uuid().optional(), taskId: z.string().uuid().optional(), machineId: z.string().uuid(),
  operation: z.enum(['install_dependency', 'install_sdk', 'provision_machine']),
  component: z.string().regex(/^[a-zA-Z0-9@][a-zA-Z0-9_+./@-]{0,99}$/),
  version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_+.-]{0,49}$/),
}).strict()

export async function provisionOwner(db: PrismaClient, actor: AuthorizedActionContext, agentId: string,
  args: unknown, runId?: string) {
  const target = input.parse(args)
  const workId = actor.actionContext.ticketWorkId
  if (!workId) {
    const { organizationId, teamId } = actor.tenant
    const { actorType, actorId: owner } = actor.actor
    if (!runId || !teamId || actorType !== 'user' || target.environmentId || target.taskId
      || !await memberCanUseTeamSection(db, teamId, owner, 'dev')) throw new Error('Computer setup unavailable.')
    const [machine, run] = await Promise.all([
      db.executor.findFirst({ where: { id: target.machineId, organizationId, removedAt: null,
        pairingOwnerUserId: owner, scopeKind: 'private', AND: [await executorInSelectedTeamWhere(db, { organizationId, teamId })] },
      select: { label: true } }),
      db.run.findFirst({ where: { id: runId, agentId, status: 'running', cancelRequestedAt: null, ticketWorkId: null,
        triggerId: null, continuationOfRunId: null, restartOfRunId: null, delegationInvocationId: null,
        agent: { organizationId, teamId, deletedAt: null, agentKind: 'shared', parentAgentId: null, systemManaged: false },
        thread: { channel: { organizationId, ...channelInTeamWhere(teamId), members: { some: { userId: owner } } } },
        executorBindings: { some: { executorId: target.machineId, operationKey: 'mcp.call', standingPolicyId: null } } },
      select: { triggerMessage: { select: { userId: true, deletedAt: true, metadata: true } } } }),
    ])
    const message = run?.triggerMessage
    if (!machine || !message || message.userId !== owner || message.deletedAt
      || !isPersonAuthoredMessageMetadata(message.metadata)) throw new Error('Computer setup unavailable.')
    return { target, owner, label: machine.label, teamId, organizationId }
  }
  const fence = await ticketWriterFence(db, workId)
  if (!target.environmentId || !target.taskId || !fence || fence.agentId !== agentId
    || fence.taskId !== target.taskId || fence.teamId !== actor.tenant.teamId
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
  if (target.environmentId && target.taskId) await authorizeDevThread(ctx, target.environmentId, target.taskId)
  const { owner, teamId, organizationId } = await provisionOwner(ctx.prisma, ctx.actorContext, ctx.agentId,
    target, ctx.run.id)
  if (!await ctx.prisma.approvalRequest.count({ where: { id: approvalId, organizationId, teamId, status: 'approved',
    argsHash: hashJsonValue(target), agentId: ctx.agentId, requiredApproverUserId: owner, toolName: 'dev_thread_provision' } })) {
    throw new Error('Computer owner approval required.')
  }
  return { state: 'awaiting_operator_setup', target, approvalId }
}
