import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'

export async function checkSetupApproval(ctx: BuiltinToolRuntimeContext, target: { taskId: string }, ownerId: string) {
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
  const decision = await authorizeToolExecution(prisma, actorContext, context, name, { ...target }, randomUUID(), auth,
    { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never, emitAudit: async () => undefined })
  assert.equal(decision.decision, 'suspend')
  if (decision.decision !== 'suspend') throw new Error('Expected Computer owner approval')
  const approval = await prisma.approvalRequest.findUniqueOrThrow({ where: { id: decision.approval.id } })
  assert.equal(approval.requiredApproverUserId, ownerId)
  assert.equal(approval.teamId, actorContext.tenant.teamId)
  assert.equal(approval.status, 'pending')
  assert.equal(approval.toolName, name)
  assert.match(JSON.stringify(approval.context), /install_sdk/)
}
