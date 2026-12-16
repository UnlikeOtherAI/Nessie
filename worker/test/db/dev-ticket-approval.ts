import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { deliverOwnerSetupCard } from '../../src/run/execute/approval-suspend.js'
import { APPROVAL_ACTIONS, type RunExecuteJobPayload } from '@nessie/schemas'
import { provisionOwner } from '../../src/run/dev-ticket-provision.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'

export async function checkSetupApproval(ctx: BuiltinToolRuntimeContext,
  target: { taskId: string; machineId: string }, ownerId: string) {
  const { prisma, actorContext } = ctx
  const name = 'dev_thread_provision'
  const [agent, channel, task, run] = await Promise.all([
    prisma.agent.findUniqueOrThrow({ where: { id: ctx.agentId } }),
    prisma.channel.findUniqueOrThrow({ where: { id: ctx.channel.id } }),
    prisma.task.findUniqueOrThrow({ where: { id: target.taskId } }),
    prisma.run.findUniqueOrThrow({ where: { id: ctx.run.id } }),
  ])
  const context = { agent, boundAgentIds: [], consumedSources: ctx.consumedSources, run, task,
    channel: { ...channel, owningTeamId: actorContext.tenant.teamId } } as unknown as RunContext
  const auth = { agentKind: 'shared' as const, allowedToolIds: new Set([name]),
    resolvedBuiltinToolIds: new Set([name]), projectDelegatedToolIds: new Set([name]),
    maySuspendForApproval: true, parentAgentId: null, toolPolicy: { [name]: true },
    resumeState: { actorContext, interactive: false, messageId: ctx.run.messageId } }
  const malformed = await authorizeToolExecution(prisma, actorContext, context, name, { machineId: 'invalid' },
    randomUUID(), auth, { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
      emitAudit: async () => undefined })
  assert.equal(malformed.decision, 'deny')
  const decision = await authorizeToolExecution(prisma, actorContext, context, name, { ...target }, randomUUID(), auth,
    { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never, emitAudit: async () => undefined })
  assert.equal(decision.decision, 'suspend')
  if (decision.decision !== 'suspend') throw new Error('Expected Computer owner approval')
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: decision.approval.id } })
  assert.equal(approval.requiredApproverUserId, ownerId)
  assert.equal(approval.teamId, actorContext.tenant.teamId)
  assert.match(JSON.stringify(approval.context), /operator perform this setup once/)
  assert.equal(approval.status, 'pending')
  assert.equal(approval.toolName, name)
  assert.match(JSON.stringify(approval.context), /install_sdk/)
  const teamId = approval.teamId!
  const externalTeamId = randomUUID()
  await prisma.team.update({ where: { id: teamId }, data: { externalTeamId } })
  await prisma.executor.update({ where: { id: target.machineId }, data: { pairingTeamId: externalTeamId } })
  try {
    assert.equal((await provisionOwner(prisma, actorContext, ctx.agentId, target)).owner, ownerId)
  } finally {
    await prisma.executor.update({ where: { id: target.machineId }, data: { pairingTeamId: teamId } })
    await prisma.team.update({ where: { id: teamId }, data: { externalTeamId: null } })
  }
  return () => checkOwnerCopy(prisma, context, actorContext, ownerId, approval.id, teamId)
}

async function checkOwnerCopy(prisma: BuiltinToolRuntimeContext['prisma'], context: RunContext,
  actorContext: BuiltinToolRuntimeContext['actorContext'], ownerId: string, approvalId: string, teamId: string) {
  const { channel, task } = context
  const organizationId = channel.organizationId
  const origin = await prisma.channel.create({ data: { organizationId, teamId, label: 'Private task',
    projectId: task.projectId, slug: 'private-' + randomUUID(), visibility: 'private' } })
  const deps = { prisma, realtimeTransport: { publishWs: async () => undefined } } as unknown as ExecutionDependencies
  const destination = await deliverOwnerSetupCard(deps, { actorContext } as RunExecuteJobPayload,
    { ...context, channel: { ...context.channel, id: origin.id } }, approvalId, APPROVAL_ACTIONS.toolInvoke)
  assert.equal(destination?.userId, ownerId)
  assert.notEqual(destination?.channelId, origin.id)
  const copy = await prisma.message.findFirstOrThrow({ where: { thread: { channelId: destination!.channelId },
    metadata: { path: ['approvalGate', 'approvalId'], equals: approvalId } } })
  assert.doesNotMatch(JSON.stringify(copy.metadata), /checkpointId|runId/)
  assert.equal(copy.content, '')
}
