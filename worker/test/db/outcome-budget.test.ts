import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { assertDelegationBudget, assertOutcomeJobInferencePrice,
  delegationBudgetState } from '../../src/run/delegation/budget.js'
import { specialistFixture } from './specialist-fixture.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

runDatabaseTest('approved outcome budget sums later roots and permits zero-cost work under a zero USD cap', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const fixture = await specialistFixture(prisma)
  try {
    const second = await prisma.run.create({ data: {
      agentId: fixture.team.agentId, threadId: fixture.team.threadId, status: 'pending',
    } })
    const job = await prisma.outcomeJob.create({ data: {
      organizationId: fixture.team.organizationId, requesterUserId: fixture.team.ownerId,
      originThreadId: fixture.team.threadId, rootRunId: fixture.team.runId,
      leadAgentId: fixture.team.agentId, title: 'Review evidence', outcome: 'Return a checked answer',
    } })
    const revision = await prisma.outcomeJobSetupRevision.create({ data: {
      outcomeJobId: job.id, revision: 1, approvedAt: new Date(), approvedByUserId: fixture.team.ownerId,
      proposal: {
        scope: { resourceRefs: [], allowedActions: ['read'], audience: { kind: 'private' } },
        budget: { currency: 'USD', maxCostCents: 0, maxTokens: 100 },
        proposedAgents: [], members: [], deliverables: ['Checked answer'],
      },
    } })
    await prisma.outcomeJob.update({ where: { id: job.id }, data: {
      status: 'working', currentSetupRevisionId: revision.id, approvedSetupRevisionId: revision.id,
    } })
    await prisma.run.updateMany({ where: { id: { in: [fixture.team.runId, second.id] } }, data: {
      outcomeJobId: job.id,
    } })
    assert.equal((await delegationBudgetState(prisma, fixture.team.runId)).reason, null)
    await assert.doesNotReject(assertDelegationBudget(prisma, fixture.team.runId),
      'a solo job with zero spend can begin under a zero USD ceiling')
    await prisma.tokenLedgerEvent.create({ data: {
      runId: second.id, organizationId: fixture.team.organizationId,
      actorId: fixture.team.ownerId, actorType: 'user', requestId: randomUUID(),
      provider: 'local', model: 'free', operationType: 'chat', occurredAt: new Date(),
      inputTokens: 101, outputTokens: 0, providerCostAmount: 0, providerCostCurrency: 'USD',
    } })
    assert.match((await delegationBudgetState(prisma, fixture.team.runId)).reason ?? '', /total token limit/)
    await assert.rejects(assertDelegationBudget(prisma, fixture.team.runId), /total token limit/)
  } finally { await fixture.cleanup(); await prisma.$disconnect() }
})

runDatabaseTest('planning access wait retains run limits before any setup is approved', async () => {
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const fixture = await specialistFixture(prisma)
  try {
    const job = await prisma.outcomeJob.create({ data: {
      organizationId: fixture.team.organizationId, requesterUserId: fixture.team.ownerId,
      originThreadId: fixture.team.threadId, rootRunId: fixture.team.runId,
      leadAgentId: fixture.team.agentId, title: 'Check available systems',
      outcome: 'Return an operating proposal', status: 'needs_access',
    } })
    await prisma.run.update({ where: { id: fixture.team.runId }, data: { outcomeJobId: job.id } })
    assert.equal((await delegationBudgetState(prisma, fixture.team.runId)).reason, null)
    await assert.doesNotReject(assertDelegationBudget(prisma, fixture.team.runId))
    await assert.doesNotReject(assertOutcomeJobInferencePrice(prisma, {
      outcomeJobId: job.id, organizationId: fixture.team.organizationId,
      local: false, provider: null, model: null,
    }), 'planning must not demand an approved monetary budget')
  } finally { await fixture.cleanup(); await prisma.$disconnect() }
})
