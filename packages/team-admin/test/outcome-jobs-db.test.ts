import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, privateAgentHomeKey } from '@nessie/schemas'
import { approveOutcomeJobSetup, assertOutcomeJobSpecialistInvocation,
  bindOutcomeJobSetupCard,
  claimOutcomeJobAccessContinuation, finishOutcomeJob,
  proposeOutcomeJobSetup, recordOutcomeJobAccessBlock, stopOutcomeJob } from '../src/outcome-jobs.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withJob = async (run: (prisma: PrismaClient, fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>) => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try { await run(prisma, fixture) } finally {
    await prisma.outcomeJob.deleteMany({ where: { organizationId: fixture.organizationId } })
    await prisma.organization.delete({ where: { id: fixture.organizationId } })
    await prisma.user.delete({ where: { id: fixture.userId } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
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
  await prisma.organizationPrincipal.create({ data: {
    organizationId: organization.id, userId: user.id,
  } })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Outcome project',
  } })
  const team = await prisma.team.create({ data: {
    projectId: project.id, name: 'Outcome team',
  } })
  const channel = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    slug: `outcome-${suffix}`, label: 'Work',
    visibility: 'public',
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const lead = await prisma.agent.create({ data: {
    organizationId: organization.id, ownerUserId: user.id, teamId: team.id,
    visibility: 'private', name: 'Lead',
  } })
  const job = await prisma.outcomeJob.create({ data: {
    organizationId: organization.id, requesterUserId: user.id,
    originThreadId: thread.id, leadAgentId: lead.id,
    title: 'Answer the question', outcome: 'A concise answer in chat',
  } })
  const actor = (userId = user.id) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  return { organizationId: organization.id, teamId: team.id, userId: user.id, job, lead, actor }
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

dbTest('one reviewed private specialist materializes in the origin team and reapproval is idempotent', async () => {
  await withJob(async (prisma, f) => {
    const revision = await proposeOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' } },
      budget: { currency: 'USD', maxTokens: 1000 },
      members: [{ coordinatorAgentId: f.lead.id, proposedAgentKey: 'reader',
        purpose: 'Read source', lifetime: 'job_only' }],
      proposedAgents: [{ key: 'reader', name: 'Reader', role: 'Researcher',
        instructions: 'Read the source.', toolIds: [] }],
      deliverables: ['Answer in chat'],
    })
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: f.job.originThreadId },
      select: { channelId: true, channel: { select: { teamId: true } } } })
    const postingRun = await prisma.run.create({ data: {
      agentId: f.lead.id, threadId: f.job.originThreadId, outcomeJobId: f.job.id,
      status: 'completed',
    } })
    const cardMessage = await prisma.message.create({ data: {
      threadId: f.job.originThreadId, agentId: f.lead.id, role: 'assistant', content: 'Review this team',
    } })
    const response = await prisma.message.create({ data: {
      threadId: f.job.originThreadId, userId: f.userId, role: 'user', content: 'Accept',
    } })
    const card = await prisma.agentCard.create({ data: {
      organizationId: f.organizationId, channelId: thread.channelId,
      threadId: f.job.originThreadId, agentId: f.lead.id, runId: postingRun.id,
      messageId: cardMessage.id, responseMessageId: response.id,
      respondentUserIds: [f.userId], spec: {}, status: 'open',
      preparedActions: { accept: { tool: 'outcome_job_approve',
        arguments: { jobId: f.job.id, revisionId: revision.id } } },
    } })
    await bindOutcomeJobSetupCard(prisma, f.job.id, revision.id, card.id)
    await prisma.agentCard.update({ where: { id: card.id }, data: {
      status: 'resolved', resolvedActionKey: 'accept', resolvedByUserId: f.userId,
      resolvedAt: new Date(),
    } })
    const approve = () => approveOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      revisionId: revision.id, responseMessageId: response.id,
    })
    assert.equal((await approve()).status, 'working')
    assert.equal((await approve()).status, 'working')
    const configured = await prisma.outcomeJobConfiguredAgent.findFirstOrThrow({ where: {
      outcomeJobId: f.job.id, proposedKey: `proposed:${revision.id}:reader`,
    } })
    const created = await prisma.agent.findUniqueOrThrow({ where: { id: configured.plannedAgentId } })
    assert.equal(created.teamId, thread.channel.teamId)
    assert.equal(created.visibility, 'private')
    const home = await prisma.channel.findUniqueOrThrow({ where: { dmKey: privateAgentHomeKey({
      agentId: created.id, organizationId: f.organizationId, ownerUserId: f.userId,
    }) } })
    assert.equal(home.teamId, thread.channel.teamId)
    assert.ok(await prisma.agentBinding.findFirst({ where: { agentId: created.id, channelId: home.id } }))
    assert.equal(await prisma.outcomeJobConfiguredAgent.count({ where: { outcomeJobId: f.job.id } }), 1)
  })
})

dbTest('chat-only work can finish without setup; unrelated access wait is refused', async () => {
  await withJob(async (prisma, f) => {
    const other = await prisma.agent.create({ data: {
      organizationId: f.organizationId, ownerUserId: f.userId, teamId: f.teamId, name: 'Other',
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
    const bob = await prisma.user.create({ data: { email: `borrowed-${randomUUID()}@test.local`,
      displayName: 'Borrowed owner' } })
    try {
      await prisma.organizationMember.create({ data: {
        organizationId: f.organizationId, userId: bob.id, role: 'member',
      } })
      await prisma.organizationPrincipal.create({ data: {
        organizationId: f.organizationId, userId: bob.id,
      } })
    const borrowed = await prisma.agent.create({ data: {
      organizationId: f.organizationId, ownerUserId: bob.id, teamId: f.teamId,
      name: 'Shared but not owned', visibility: 'team',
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
    } finally {
      await prisma.agent.deleteMany({ where: { organizationId: f.organizationId, ownerUserId: bob.id } })
      await prisma.organizationMember.deleteMany({ where: { organizationId: f.organizationId, userId: bob.id } })
      await prisma.user.delete({ where: { id: bob.id } })
    }
  })
})

dbTest('a cyclic proposed team is rejected before writing a revision', async () => {
  await withJob(async (prisma, f) => {
    await assert.rejects(proposeOutcomeJobSetup(prisma, f.actor(), f.job.id, {
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' } },
      budget: { currency: 'USD', maxTokens: 1000 },
      members: [
        { proposedCoordinatorKey: 'a', proposedAgentKey: 'b', purpose: 'First handoff', lifetime: 'job_only' },
        { proposedCoordinatorKey: 'b', proposedAgentKey: 'a', purpose: 'Return loop', lifetime: 'job_only' },
      ],
      proposedAgents: ['a', 'b'].map((key) => ({ key, name: key,
        role: 'Researcher', instructions: 'Work on the task.', toolIds: [] })),
      deliverables: ['Answer in chat'],
    }), { code: 'OUTCOME_JOB_TEAM_CYCLE' })
    assert.equal(await prisma.outcomeJobSetupRevision.count({ where: { outcomeJobId: f.job.id } }), 0)
  })
})

dbTest('an access wait claims only after verification and only once', async () => {
  await withJob(async (prisma, f) => {
    const run = await prisma.run.create({ data: {
      agentId: f.lead.id, threadId: f.job.originThreadId, outcomeJobId: f.job.id,
      status: 'waiting_input',
    } })
    const block = await recordOutcomeJobAccessBlock(prisma, f.actor(), f.job.id, {
      agentId: f.lead.id, runId: run.id,
      operationKey: 'read:source', operation: 'Read the source', resourceKind: 'executor',
      resourceId: randomUUID(), grantOperationKey: 'file.read', completedEffects: ['found target'],
    })
    const claim = (authorized: boolean) => claimOutcomeJobAccessContinuation(
      prisma, f.actor(), f.job.id, block.id, {
        verify: async () => authorized,
        resume: async (_tx, waiting) => waiting.operationKey,
      },
    )
    await assert.rejects(claim(false), { code: 'OUTCOME_JOB_ACCESS_STILL_MISSING' })
    assert.equal((await prisma.outcomeJobAccessBlock.findUniqueOrThrow({ where: { id: block.id } })).status,
      'waiting')
    assert.equal(await claim(true), 'read:source')
    await assert.rejects(claim(true), { code: 'OUTCOME_JOB_NOT_ACTIVE' })
    assert.equal((await prisma.outcomeJob.findUniqueOrThrow({ where: { id: f.job.id } })).status, 'planning')
  })
})

dbTest('job dispatch keeps its approved executable route revision until explicitly disabled', async () => {
  await withJob(async (prisma, f) => {
    const specialist = await prisma.agent.create({ data: {
      organizationId: f.organizationId, ownerUserId: f.userId, teamId: f.teamId,
      visibility: 'private', name: 'Specialist',
    } })
    const profile = await prisma.inferenceRoutingProfile.create({ data: {
      organizationId: f.organizationId, label: 'Curated', mode: 'single',
      enabled: true, lifecycleStatus: 'approved', createdByActorId: f.userId,
      updatedByActorId: f.userId,
    } })
    const snapshot = (model: string) => ({
      routeGraph: { stages: [{ role: 'executor', provider: 'openai', model }] },
      label: 'Curated', guidance: 'Use for concise research.',
      intendedUses: 'Research', limitations: 'No live web access.',
    })
    const first = await prisma.inferenceRoutingProfileRevision.create({ data: {
      organizationId: f.organizationId, profileId: profile.id, revision: 1,
      snapshot: snapshot('model-one'), createdByActorId: f.userId,
    } })
    await prisma.inferenceRoutingProfile.update({ where: { id: profile.id },
      data: { currentRevisionId: first.id } })
    const setup = await prisma.outcomeJobSetupRevision.create({ data: {
      outcomeJobId: f.job.id, revision: 1, proposal: {}, approvedAt: new Date(),
      approvedByUserId: f.userId,
    } })
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: {
      status: 'working', currentSetupRevisionId: setup.id, approvedSetupRevisionId: setup.id,
    } })
    await prisma.outcomeJobSpecialist.create({ data: {
      outcomeJobId: f.job.id, organizationId: f.organizationId,
      coordinatorAgentId: f.lead.id, specialistAgentId: specialist.id,
      setupRevisionId: setup.id, purpose: 'Find evidence', lifetime: 'job_only',
      routingProfileId: profile.id, routingProfileRevisionId: first.id,
      targetOwnerUserId: f.userId,
    } })
    const dispatch = () => assertOutcomeJobSpecialistInvocation(prisma, {
      actorContext: f.actor(), outcomeJobId: f.job.id,
      coordinatorAgentId: f.lead.id, specialistAgentId: specialist.id,
    })
    assert.equal((await dispatch()).route?.model, 'model-one')
    const second = await prisma.inferenceRoutingProfileRevision.create({ data: {
      organizationId: f.organizationId, profileId: profile.id, revision: 2,
      snapshot: snapshot('model-two'), createdByActorId: f.userId,
    } })
    await prisma.inferenceRoutingProfile.update({ where: { id: profile.id }, data: {
      currentRevisionId: second.id,
    } })
    assert.equal((await dispatch()).route?.revisionId, first.id)
    assert.equal((await dispatch()).route?.model, 'model-one')
    await prisma.inferenceRoutingProfile.update({ where: { id: profile.id }, data: { enabled: false } })
    await assert.rejects(dispatch(), { code: 'OUTCOME_JOB_PROFILE_UNAVAILABLE' })
  })
})
