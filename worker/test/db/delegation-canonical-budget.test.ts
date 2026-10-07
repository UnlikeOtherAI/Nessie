import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { initializeRootBudget, reserveRootInference, settleRootInference } from '@nessie/team-admin'
import { delegationBudgetState } from '../../src/run/delegation/budget.js'
import { specialistFixture } from './specialist-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('admitted roots use one technical allowance instead of recomputing legacy thresholds', async () => {
  const prisma = new PrismaClient()
  const fixture = await specialistFixture(prisma)
  const rootRunId = fixture.team.runId
  try {
    await prisma.agent.update({ where: { id: fixture.team.agentId }, data: {
      runLimits: { maxTokens: 100, maxIterations: 1, maxWallclockMs: 1 },
    } })
    await initializeRootBudget(prisma, { rootRunId,
      initialLimits: { maxTokens: 1000, maxCalls: 10, maxToolCalls: 10, maxActiveMs: 120000, maxWallMs: 120000 },
      initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } })
    await reserveRootInference(prisma, { rootRunId, invocationId: 'fixture-inference',
      inputTokens: 500, maxOutputTokens: 1, activeMs: 1 })
    await settleRootInference(prisma, { rootRunId, invocationId: 'fixture-inference', status: 'confirmed',
      inputTokens: 500, outputTokens: 0, activeMs: 1 })
    await prisma.tokenLedgerEvent.create({ data: { runId: rootRunId,
      organizationId: fixture.team.organizationId, actorId: fixture.team.ownerId, actorType: 'user',
      requestId: rootRunId, provider: 'openai', model: 'fixture', operationType: 'chat',
      occurredAt: new Date(), inputTokens: 500, outputTokens: 0 } })
    assert.equal((await delegationBudgetState(prisma, rootRunId)).reason, null)
    await assert.rejects(reserveRootInference(prisma, { rootRunId, invocationId: 'too-large',
      inputTokens: 501, maxOutputTokens: 1, activeMs: 1 }), /allowance|limit|exhausted/i)
    await prisma.run.update({ where: { id: rootRunId }, data: { cancelRequestedAt: new Date() } })
    assert.match((await delegationBudgetState(prisma, rootRunId)).reason ?? '', /cancelled/)
  } finally {
    await fixture.cleanup()
    await prisma.$disconnect()
  }
})
