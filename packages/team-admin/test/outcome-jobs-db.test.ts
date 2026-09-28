import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { approveOutcomeJobSetup, finishOutcomeJob,
  proposeOutcomeJobSetup, recordOutcomeJobAccessBlock, stopOutcomeJob } from '../src/outcome-jobs.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withJob = async (run: (prisma: PrismaClient, fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>) => {
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try { await run(prisma, fixture) } finally {
    await prisma.organization.delete({ where: { id: fixture.organizationId } })
    await prisma.user.delete({ where: { id: fixture.userId } })
    await prisma.$disconnect()
  }
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Outcome ${suffix}` } })
  const user = await prisma.user.create({ data: {
    email: `outcome-${suffix}@test.local`, displayName: 'Requester',
  } })
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: user.id, role: 'member',
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, slug: `outcome-${suffix}`, label: 'Work',
    visibility: 'public',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const lead = await prisma.agent.create({ data: {
    organizationId: organization.id, ownerUserId: user.id,
    visibility: 'private', name: 'Lead',
  } })
  const job = await prisma.outcomeJob.create({ data: {
    organizationId: organization.id, requesterUserId: user.id,
    originThreadId: thread.id, leadAgentId: lead.id,
    title: 'Answer the question', outcome: 'A concise answer in chat',
  } })
  const actor = (userId = user.id) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: organization.id }, actionContext: { requestId: randomUUID() },
  })
  return { organizationId: organization.id, userId: user.id, job, lead, actor }
}

dbTest('a reviewed setup cannot be approved by a model-supplied response id', async () => {
  await withJob(async (prisma, f) => {
    const revision = await proposeOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' } },
      budget: { currency: 'USD', maxCostCents: 0, maxTokens: 1000 },
      members: [], proposedAgents: [{ key: 'researcher', name: 'Researcher',
        role: 'Read the source', instructions: 'Use the provided document.', toolIds: [] }],
      deliverables: ['Answer in chat'],
    })
    assert.equal(await prisma.agent.count({ where: { organizationId: f.organizationId } }), 1,
      'proposal never materializes a specialist')
    await assert.rejects(approveOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      revisionId: revision.id, responseMessageId: randomUUID(),
    }), { code: 'OUTCOME_JOB_APPROVAL_PROOF_INVALID' })
    assert.equal(await prisma.agent.count({ where: { organizationId: f.organizationId } }), 1)
    await assert.rejects(finishOutcomeJob(prisma, f.actor(), f.job.id), {
      code: 'OUTCOME_JOB_NOT_ACTIVE',
    })
    await stopOutcomeJob(prisma, f.actor(), f.job.id)
    await assert.rejects(approveOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      revisionId: revision.id, responseMessageId: randomUUID(),
    }), { code: 'OUTCOME_JOB_PROPOSAL_STALE' })
  })
})

dbTest('chat-only work can finish without setup; unrelated access wait is refused', async () => {
  await withJob(async (prisma, f) => {
    const other = await prisma.agent.create({ data: {
      organizationId: f.organizationId, ownerUserId: f.userId, name: 'Other',
    } })
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: f.job.originThreadId } })
    const run = await prisma.run.create({ data: {
      agentId: other.id, threadId: thread.id, status: 'running',
    } })
    await assert.rejects(recordOutcomeJobAccessBlock(prisma, f.actor(), f.job.id, {
      agentId: other.id, runId: run.id, operationKey: 'read:file', operation: 'Read file',
      resourceKind: 'executor', resourceId: randomUUID(), grantOperationKey: 'file.read',
    }), { code: 'OUTCOME_JOB_RUN_INVALID' })
    const finished = await finishOutcomeJob(prisma, f.actor(), f.job.id)
    assert.equal(finished.status, 'completed')
    assert.equal((await finishOutcomeJob(prisma, f.actor(), f.job.id)).id, finished.id)
  })
})

dbTest('a visible borrowed agent is not enlisted without edit authority', async () => {
  await withJob(async (prisma, f) => {
    const borrowed = await prisma.agent.create({ data: {
      organizationId: f.organizationId, name: 'Shared but not owned', visibility: 'team',
    } })
    await prisma.agentBinding.create({ data: {
      agentId: borrowed.id, channelId: (await prisma.thread.findUniqueOrThrow({
        where: { id: f.job.originThreadId }, select: { channelId: true },
      })).channelId,
    } })
    await assert.rejects(proposeOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' } },
      budget: { currency: 'USD', maxTokens: 1000 },
      members: [{ coordinatorAgentId: f.lead.id, specialistAgentId: borrowed.id,
        purpose: 'Read the shared file.', lifetime: 'borrowed' }],
      proposedAgents: [], deliverables: ['Answer in chat'],
    }), { code: 'OUTCOME_JOB_ENLISTMENT_DENIED' })
    assert.equal(await prisma.outcomeJobSetupRevision.count({ where: { outcomeJobId: f.job.id } }), 0)
  })
})
