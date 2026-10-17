import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, privateAgentHomeKey } from '@nessie/schemas'
import { approveOutcomeJobSetup, assertOutcomeJobSpecialistInvocation,
  bindOutcomeJobSetupCard,
  claimOutcomeJobAccessContinuation, finishOutcomeJob,
  proposeOutcomeJobSetup, recordOutcomeJobAccessBlock, stopOutcomeJob } from '../src/outcome-jobs.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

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

dbTest('bound approval admits two requester agents in one transaction and refuses a revoked team', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const externalOrgId = `outcome-org-${suffix}`
  const externalTeamId = `outcome-team-${suffix}`
  const subject = `outcome-owner-${suffix}`
  const identity = { organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 7 }
  const previousEnv = Object.fromEntries([
    'UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_BASE_URL', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CONFIG_JWT_KID', 'UOA_CLIENT_SECRET', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
  ].map((key) => [key, process.env[key]]))
  const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs8' }).toString()
  Object.assign(process.env, {
    UOA_DOMAIN: 'nessie.example.test', UOA_CONFIG_URL: 'https://nessie.example.test/config',
    UOA_BASE_URL: 'https://8.8.8.8', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
    UOA_CONFIG_JWT_KID: `outcome-${suffix}`, UOA_CLIENT_SECRET: 'test-only-secret',
    UOA_JWKS_URL: 'https://nessie.example.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  })
  const originalFetch = globalThis.fetch
  let teamActive = true
  let unavailable = false
  globalThis.fetch = async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (unavailable) return new Response('{}', { status: 503 })
    if (url.pathname.endsWith('/org/me')) {
      return Response.json({ org: {
        org_id: externalOrgId, org_role: 'owner',
        teams: teamActive ? [externalTeamId] : [],
        team_roles: teamActive ? { [externalTeamId]: 'admin' } : {},
      } })
    }
    return new Response('{}', { status: 404 })
  }
  let organizationCreated = false
  try {
    await prisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
      organizationCreated = true
      await tx.user.create({ data: { id: userId, uoaSub: subject } })
      await tx.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
      await tx.project.create({ data: { id: projectId, organizationId, name: null } })
      await tx.team.create({ data: { id: teamId, projectId, name: null, externalOrgId, externalTeamId } })
      await tx.project.update({ where: { id: projectId }, data: { teamId } })
      await tx.productAccountLink.create({ data: {
        organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject,
        uoaTokenVersion: 7, activeOrgId: externalOrgId, activeTeamId: externalTeamId,
      } })
    })
    const channel = await prisma.channel.create({ data: { organizationId, projectId, teamId,
      slug: `outcome-bound-${suffix}`, label: 'Work', visibility: 'public' } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const lead = await prisma.agent.create({ data: { organizationId, ownerUserId: userId, teamId,
      visibility: 'private', name: 'Bound lead' } })
    const job = await prisma.outcomeJob.create({ data: { organizationId, requesterUserId: userId,
      originThreadId: thread.id, leadAgentId: lead.id, title: 'Bound approval', outcome: 'A response' } })
    const actor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity },
    })
    const rosterDeps: UoaRosterDeps = {
      resolveHost: async () => ['8.8.8.8'],
      fetchImpl: async (resource) => {
        const path = new URL(String(resource)).pathname
        if (unavailable) return new Response('{}', { status: 503 })
        if (path.endsWith('/org/me')) return Response.json({ org: {
          org_id: externalOrgId, org_role: 'owner', teams: teamActive ? [externalTeamId] : [],
          team_roles: teamActive ? { [externalTeamId]: 'admin' } : {},
        } })
        if (path.endsWith('/members')) return Response.json({ data: teamActive ? [{
          subject, status: 'ACTIVE', role: 'member', orgRole: 'owner', identity: { displayName: 'Live owner' },
        }] : [], meta: { hasMore: false } })
        return new Response('{}', { status: 404 })
      },
    }
    const proposal = (names: string[]) => ({
      scope: { resourceRefs: [], allowedActions: [], audience: { kind: 'private' as const } },
      budget: { currency: 'USD' as const, maxTokens: 1000 }, members: [],
      proposedAgents: names.map((name) => ({ key: name.toLowerCase(), name,
        role: 'Researcher', instructions: 'Read the source.', toolIds: [] })),
      deliverables: ['Answer in chat'],
    })
    const bindResolvedCard = async (jobId: string, revisionId: string) => {
      const postingRun = await prisma.run.create({ data: {
        agentId: lead.id, threadId: thread.id, outcomeJobId: jobId, status: 'completed',
      } })
      const cardMessage = await prisma.message.create({ data: {
        threadId: thread.id, agentId: lead.id, role: 'assistant', content: 'Review this setup',
      } })
      const response = await prisma.message.create({ data: {
        threadId: thread.id, userId, role: 'user', content: 'Accept',
      } })
      const card = await prisma.agentCard.create({ data: {
        organizationId, channelId: channel.id, threadId: thread.id, agentId: lead.id,
        runId: postingRun.id, messageId: cardMessage.id, responseMessageId: response.id,
        respondentUserIds: [userId], spec: {}, status: 'open',
        preparedActions: { accept: { tool: 'outcome_job_approve', arguments: { jobId, revisionId } } },
      } })
      await bindOutcomeJobSetupCard(prisma, jobId, revisionId, card.id)
      await prisma.agentCard.update({ where: { id: card.id }, data: {
        status: 'resolved', resolvedActionKey: 'accept', resolvedByUserId: userId, resolvedAt: new Date(),
      } })
      return response.id
    }

    const revision = await proposeOutcomeJobSetup(prisma, actor(), job.id,
      proposal(['Bound One', 'Bound Two']), undefined, undefined, rosterDeps)
    const responseId = await bindResolvedCard(job.id, revision.id)
    await approveOutcomeJobSetup(prisma, actor(), job.id, {
      revisionId: revision.id, responseMessageId: responseId,
    }, rosterDeps)
    const configured = await prisma.outcomeJobConfiguredAgent.findMany({ where: { outcomeJobId: job.id } })
    assert.equal(configured.length, 2)
    const approvedAgentIds = configured.map(({ plannedAgentId }) => plannedAgentId)
    assert.equal(await prisma.agent.count({ where: { id: { in: approvedAgentIds } } }), 2)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId, userId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId, userId } }), 0)
    assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: {
      email: true, displayName: true, avatarUrl: true,
    } }), { email: null, displayName: null, avatarUrl: null })

    const revokedJob = await prisma.outcomeJob.create({ data: { organizationId, requesterUserId: userId,
      originThreadId: thread.id, leadAgentId: lead.id, title: 'Revoked approval', outcome: 'A response' } })
    const revokedRevision = await proposeOutcomeJobSetup(prisma, actor(), revokedJob.id,
      proposal(['Never created']), undefined, undefined, rosterDeps)
    const revokedResponseId = await bindResolvedCard(revokedJob.id, revokedRevision.id)
    teamActive = false
    const before = await prisma.agent.count({ where: { organizationId } })
    await assert.rejects(approveOutcomeJobSetup(prisma, actor(), revokedJob.id, {
      revisionId: revokedRevision.id, responseMessageId: revokedResponseId,
    }, rosterDeps), { code: 'OUTCOME_JOB_ACCESS_DENIED' })
    assert.equal(await prisma.agent.count({ where: { organizationId } }), before)
    teamActive = true
    unavailable = true
    await assert.rejects(approveOutcomeJobSetup(prisma, actor(), revokedJob.id, {
      revisionId: revokedRevision.id, responseMessageId: revokedResponseId,
    }, rosterDeps), { code: 'OUTCOME_JOB_ACCESS_DENIED' })
    assert.equal(await prisma.agent.count({ where: { organizationId } }), before)
  } finally {
    try {
      if (organizationCreated) {
        await prisma.outcomeJob.deleteMany({ where: { organizationId } })
        await prisma.organization.deleteMany({ where: { id: organizationId } })
      }
      await prisma.user.deleteMany({ where: { id: userId } })
    } finally {
      globalThis.fetch = originalFetch
      await prisma.$disconnect()
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  }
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
