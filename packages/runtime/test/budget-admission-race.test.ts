import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { admitRunToBudget } from '../src/budget.js'

const runIfDatabase = process.env.DATABASE_URL ? test : test.skip

type Fixture = {
  organizationId: string
  runIds: string[]
  agentId: string
  threadId: string
  channelId: string
  teamId: string
  projectId: string
}

const seed = async (prisma: PrismaClient, runCount: number): Promise<Fixture> => {
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const channelId = randomUUID()
  const threadId = randomUUID()
  const agentId = randomUUID()
  const runIds = Array.from({ length: runCount }, () => randomUUID())

  await prisma.organization.create({ data: { id: organizationId, name: 'Budget admission' } })
  await prisma.project.create({ data: { id: projectId, name: 'Budget admission', organizationId } })
  await prisma.team.create({ data: { id: teamId, name: 'Budget admission', projectId } })
  await prisma.channel.create({
    data: {
      id: channelId,
      label: 'Budget admission',
      organizationId,
      projectId,
      slug: `budget-admission-${channelId}`,
      teamId,
    },
  })
  await prisma.thread.create({ data: { channelId, id: threadId } })
  await prisma.agent.create({ data: { id: agentId, name: 'Budget admission' } })
  for (const id of runIds) {
    await prisma.run.create({ data: { agentId, id, threadId } })
  }
  return { agentId, channelId, organizationId, projectId, runIds, teamId, threadId }
}

const cleanup = async (prisma: PrismaClient, fixture: Fixture): Promise<void> => {
  await prisma.budgetReservation.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.tokenLedgerEvent.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.budget.deleteMany({ where: { organizationId: fixture.organizationId } })
  await prisma.run.deleteMany({ where: { id: { in: fixture.runIds } } })
  await prisma.thread.deleteMany({ where: { id: fixture.threadId } })
  await prisma.channel.deleteMany({ where: { id: fixture.channelId } })
  await prisma.agent.deleteMany({ where: { id: fixture.agentId } })
  await prisma.team.deleteMany({ where: { id: fixture.teamId } })
  await prisma.project.deleteMany({ where: { id: fixture.projectId } })
  await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
}


for (const mode of ['warn', 'enforce', 'degrade'] as const) {
  runIfDatabase(`concurrent work continues beyond ${mode} cost and token suggestions`, async () => {
    const prisma = new PrismaClient()
    const f = await seed(prisma, 8)
    try {
      await prisma.budget.create({ data: {
        organizationId: f.organizationId, scopeType: 'organization', scopeId: f.organizationId,
        mode, period: 'monthly', costLimitUsd: 1, tokenLimit: 1, blockHumansWhenOver: true,
        degradeModel: 'cheaper-model', degradeProvider: 'openai',
      } })
      const results = await Promise.all(f.runIds.map((runId, index) => admitRunToBudget(prisma,
        { organizationId: f.organizationId },
        { runId, isHuman: index % 2 === 0, estimate: { costUsd: 100, tokens: 10_000 } })))
      assert(results.every(result => result.decision.action === 'allow'))
      assert(results.every(result => result.alert?.spentUsd === 0 && result.alert?.spentTokens === 0))
      assert.equal(await prisma.budgetReservation.count({ where: { organizationId: f.organizationId } }), 0)
    } finally { await cleanup(prisma, f); await prisma.$disconnect() }
  })
}
