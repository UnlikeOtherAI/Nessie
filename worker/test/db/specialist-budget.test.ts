import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { delegationBudgetState } from '../../src/run/delegation/budget.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('concurrent delegation cannot exceed fan-out and every descendant shares the original spend limits', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  try {
    const target = await f.addSpecialist('Economical discovery')
    const attempts = await Promise.allSettled(Array.from({ length: 9 }, () =>
      f.delegate(target.id, { ...f.context })))
    assert.equal(attempts.filter((attempt) => attempt.status === 'fulfilled').length, 8)
    assert.equal(attempts.filter((attempt) => attempt.status === 'rejected').length, 1)
    await sweepAgentDelegations(prisma)
    const assignments = await prisma.agentDelegation.findMany({
      where: { rootRunId: f.team.runId }, orderBy: { createdAt: 'asc' },
    })
    const runIds = [f.team.runId, assignments[0]!.targetRunId!]
    await prisma.tokenLedgerEvent.createMany({ data: runIds.map((runId) => ({
      runId, organizationId: f.team.organizationId, actorId: f.team.ownerId,
      actorType: 'user', requestId: runId, provider: 'openai', model: 'economical', operationType: 'chat',
      occurredAt: new Date(), inputTokens: 60, outputTokens: 0, providerCostAmount: 0.6, providerCostCurrency: 'USD',
    })) })
    for (const [rootAgentLimits, reason] of [
      [{ maxTokens: 100 }, /shared token limit/],
      [{ maxCostCents: 100 }, /shared cost limit/],
      [{ maxIterations: 2 }, /shared inference limit/],
    ] as const) {
      await prisma.agentDelegation.updateMany({ where: { rootRunId: f.team.runId }, data: { rootAgentLimits } })
      assert.match((await delegationBudgetState(prisma, f.team.runId)).reason ?? '', reason)
    }
    await sweepAgentDelegations(prisma)
    assert.equal(await prisma.agentDelegation.count({
      where: { rootRunId: f.team.runId, status: 'cancelled' },
    }), 8)
  } finally { await f.cleanup(); await prisma.$disconnect() }
})
