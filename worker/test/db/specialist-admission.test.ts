import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { admitDelegationRun } from '../../src/run/delegation/admission.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('redelivery of a parked run cannot cancel its newer continuation', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Specialist')
    const assignment = await f.delegate(target.id)
    await sweepAgentDelegations(prisma)
    const child = await f.childContext(assignment)
    await prisma.run.update({ where: { id: child.run.id }, data: { status: 'waiting_input' } })
    const continuation = await prisma.run.create({ data: {
      agentId: target.id, threadId: child.run.threadId, continuationOfRunId: child.run.id,
      delegationRootRunId: f.team.runId, delegationInvocationId: assignment.id, delegationDepth: 1,
      triggerMessageId: child.run.messageId, status: 'pending',
    } })
    await prisma.agentDelegation.update({ where: { id: assignment.id }, data: {
      targetRunId: continuation.id, status: 'working',
    } })
    assert.equal(await admitDelegationRun(prisma, child.run.id), false)
    assert.equal(await admitDelegationRun(prisma, continuation.id), true)
    assert.equal((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).status, 'working')
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: continuation.id } })).status, 'pending')
  } finally { await f.cleanup(); await prisma.$disconnect() }
})

for (const stage of ['dependency', 'coordinator'] as const) {
  runDatabaseTest(`queued ${stage} inference rechecks the actual returned-source union`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const f = await specialistFixture(prisma)
    try {
      const researcher = await f.addSpecialist('Researcher')
      const evidence = await f.addSpecialist('Restricted evidence')
      const research = await f.delegate(researcher.id)
      const planner = stage === 'dependency' ? await f.addSpecialist('Planner') : null
      const planning = planner ? await f.delegate(planner.id, f.context, [research.id]) : null
      await sweepAgentDelegations(prisma)
      const child = await f.childContext(research)
      child.consumedSources!.add({ scopeType: 'agent', scopeId: evidence.id })
      await f.complete(child, 'Evidence only the original owner may read.')
      await f.complete(f.context, 'Waiting for the result.')
      await sweepAgentDelegations(prisma)
      await sweepAgentDelegations(prisma)
      const next = planning
        ? await prisma.run.findFirstOrThrow({ where: { delegationInvocationId: planning.id } })
        : await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: f.team.runId } })
      const trigger = await prisma.message.findUniqueOrThrow({
        where: { id: next.triggerMessageId! }, include: { basisScopes: true },
      })
      assert(trigger.basisScopes.some((scope) => scope.scopeId === evidence.id))
      assert.equal(await admitDelegationRun(prisma, next.id), true)
      await prisma.agent.update({ where: { id: evidence.id }, data: { ownerUserId: f.team.memberId } })
      assert.equal(await admitDelegationRun(prisma, next.id), false)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: next.id } })).status, 'cancelled')
      assert.equal((await prisma.task.findFirstOrThrow({ where: { runId: next.id } })).status, 'cancelled')
    } finally { await f.cleanup(); await prisma.$disconnect() }
  })
}

for (const refusal of ['revocation', 'budget'] as const) {
  runDatabaseTest(`parked specialist respects ${refusal === 'revocation' ? 'revocation' : 'advisory effort targets'}`, async () => {
    const prisma = new PrismaClient()
    await assertGlobalQueuesQuiet(prisma)
    const f = await specialistFixture(prisma)
    try {
      const specialist = await f.addSpecialist('Specialist awaiting an answer')
      const assignment = await f.delegate(specialist.id)
      await sweepAgentDelegations(prisma)
      const child = await f.childContext(assignment)
      await prisma.run.update({ where: { id: child.run.id }, data: { status: 'waiting_input' } })
      const message = await prisma.message.create({ data: {
        threadId: child.run.threadId, role: 'assistant', content: 'Choose the research scope.',
      } })
      const card = await prisma.agentCard.create({ data: {
        organizationId: f.team.organizationId, channelId: child.channel.id, threadId: child.run.threadId,
        messageId: message.id, agentId: specialist.id, runId: child.run.id, waitRunId: child.run.id,
        spec: { blocks: [] }, respondentUserIds: [f.team.ownerId],
      } })
      const priorTask = await prisma.task.findFirstOrThrow({ where: { runId: child.run.id } })
      if (refusal === 'revocation') await prisma.agentSpecialist.update({
        where: { id: assignment.relationshipId! }, data: { enabled: false },
      })
      else {
        await prisma.agentDelegation.update({ where: { id: assignment.id }, data: {
          rootAgentLimits: { maxToolCalls: 1 },
        } })
        await prisma.toolCall.create({ data: {
          runId: f.team.runId, agentId: f.team.agentId, toolName: 'test', inputSummary: 'test', startedAt: new Date(),
        } })
      }
      await sweepAgentDelegations(prisma)
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: child.run.id } })).status,
        refusal === 'revocation' ? 'cancelled' : 'waiting_input')
      assert.equal((await prisma.task.findFirstOrThrow({ where: { runId: child.run.id } })).status,
        refusal === 'revocation' ? 'cancelled' : priorTask.status)
      assert.equal((await prisma.agentCard.findUniqueOrThrow({ where: { id: card.id } })).status,
        refusal === 'revocation' ? 'cancelled' : card.status)
    } finally { await f.cleanup(); await prisma.$disconnect() }
  })
}
