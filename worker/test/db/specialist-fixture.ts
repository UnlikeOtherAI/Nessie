import { admitGenericWorkerContext } from '../../src/run/generic-worker-assignment.js'
import { randomUUID } from 'node:crypto'
import type { AgentDelegation, PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildContext, cleanup, seed } from './agent-handoff-fixture.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { recordDelegationCompletion } from '../../src/run/delegation/completion.js'
import { runAgentSpecialistDelegateTool } from '../../src/run/delegation/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export const specialistFixture = async (prisma: PrismaClient) => {
  const team = await seed(prisma)
  await prisma.agent.update({ where: { id: team.agentId }, data: {
    ownerUserId: team.ownerId, visibility: 'private', provider: 'openai', model: 'fixture-parent',
    effort: 'medium', runLimits: { maxTokens: 50_000 },
  } })
  const context = buildContext(prisma, team)
  Object.assign(context.runContext!, { workerModelSnapshot: { version: 1, lane: 'cloud',
    provider: 'openai', model: 'fixture-parent', effort: 'medium', temperature: 0.4 } })
  context.channel.projectId = team.projectId
  context.channel.teamId = team.teamId
  const addSpecialist = async (name: string, coordinatorAgentId = team.agentId, shared = false) => {
    const target = await prisma.agent.create({ data: {
      name, organizationId: team.organizationId, role: 'specialist', ownerUserId: team.ownerId,
      visibility: shared ? 'team' : 'private', provider: 'openai', model: 'economical-specialist',
      teamId: team.teamId, projectId: team.projectId,
      toolPolicy: { ticket_create: true, web_search: true },
    } })
    await prisma.agentSpecialist.create({ data: {
      organizationId: team.organizationId, coordinatorAgentId, specialistAgentId: target.id,
      targetOwnerUserId: team.ownerId, createdByUserId: team.ownerId,
      enlistmentActorContext: context.actorContext, purpose: `Work assigned to ${name}`,
    } })
    return target
  }
  const delegate = async (targetAgentId: string, from = context, dependsOn: string[] = []) => {
    from.toolCallId = randomUUID()
    await runAgentSpecialistDelegateTool(from, { agentId: targetAgentId, brief: 'Find evidence and return it.', dependsOn })
    return prisma.agentDelegation.findUniqueOrThrow({ where: {
      correlationKey: `delegation:${from.run.id}:${from.toolCallId}`,
    } })
  }
  const childContext = async (assignment: AgentDelegation): Promise<BuiltinToolRuntimeContext> => {
    const current = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    const run = await prisma.run.findUniqueOrThrow({
      where: { id: current.targetRunId! }, include: { thread: { include: { channel: true } } },
    })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `specialist-assignment:${current.id}` } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    const next = buildContext(prisma, {
      ...team, agentId: current.targetAgentId, runId: run.id, threadId: run.threadId, channelId: run.thread.channelId,
    })
    next.actorContext = payload.actorContext
    next.channel = run.thread.channel
    next.run.interactive = false
    next.run.messageId = payload.messageId
    next.runContext!.channel = run.thread.channel
    next.runContext!.run = { ...next.runContext!.run, ...run }
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: current.targetAgentId } })
    Object.assign(next.runContext!.agent, { id: agent.id, model: agent.model, provider: agent.provider,
      effort: agent.effort, parentAgentId: agent.parentAgentId, visibility: agent.visibility,
      ownerUserId: agent.ownerUserId })
    Object.assign(next.runContext!, { workerModelSnapshot: { version: 1, lane: 'cloud',
      provider: agent.provider, model: agent.model, effort: agent.effort, temperature: 0.4 } })
    await admitGenericWorkerContext(prisma, next.runContext!)
    return next
  }
  const complete = async (from: BuiltinToolRuntimeContext, text: string) => {
    from.runContext!.consumedSources = from.consumedSources ?? createConsumedSourceSink()
    await prisma.$transaction(async (tx) => {
      await recordDelegationCompletion(tx, from.runContext!, text)
      await tx.run.update({ where: { id: from.run.id }, data: { status: 'completed', finishedAt: new Date() } })
    })
  }
  return { team, context, addSpecialist, delegate, childContext, complete, cleanup: () => cleanup(prisma, team) }
}
