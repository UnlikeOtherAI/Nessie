import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { listAgentsForUser } from '../src/agent-list.js'
import { loadOutcomeJobGraph } from '../src/outcome-job-graph.js'
import { getOutcomeJobRecord } from '../src/outcome-job-presenter.js'
import { saveOutcomeJobTeam } from '../src/outcome-job-save-team.js'
import { createOutcomeJob } from '../src/outcome-jobs.js'

const databaseTest = process.env['DATABASE_URL'] ? test : test.skip

const withJob = async (run: (prisma: PrismaClient, fixture: Awaited<ReturnType<typeof seed>>) => Promise<void>) => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const fixture = await seed(prisma)
  try { await run(prisma, fixture) } finally {
    await prisma.outcomeJob.deleteMany({ where: { organizationId: fixture.organization.id } })
    await prisma.organization.delete({ where: { id: fixture.organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.alice.id, fixture.bob.id] } } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `outcome-presenter-${suffix}` } })
  const alice = await prisma.user.create({ data: {
    email: `outcome-alice-${suffix}@example.test`, displayName: 'Alice',
  } })
  const bob = await prisma.user.create({ data: {
    email: `outcome-bob-${suffix}@example.test`, displayName: 'Bob',
  } })
  await prisma.organizationMember.createMany({ data: [alice, bob].map(({ id: userId }) => ({
    organizationId: organization.id, userId, role: 'member' as const,
  })) })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Outcome project',
  } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Outcome team' } })
  await prisma.teamMember.createMany({ data: [alice, bob].map(({ id: userId }) => ({
    teamId: team.id, userId, role: 'member' as const,
  })) })
  const origin = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    slug: `origin-${suffix}`, label: 'Origin', visibility: 'public',
  } })
  const source = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    slug: `source-${suffix}`, label: 'Source', visibility: 'private',
  } })
  await prisma.channelMember.create({ data: { channelId: source.id, userId: alice.id } })
  const thread = await prisma.thread.create({ data: { channelId: origin.id } })
  const lead = await prisma.agent.create({ data: {
    organizationId: organization.id, ownerUserId: bob.id, teamId: team.id,
    name: 'Shared lead', visibility: 'team',
  } })
  await prisma.agentBinding.create({ data: { agentId: lead.id, channelId: origin.id } })
  const specialist = await prisma.agent.create({ data: {
    organizationId: organization.id, ownerUserId: alice.id, teamId: team.id,
    name: 'Specialist', visibility: 'private',
  } })
  const context = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: alice.id, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: randomUUID() },
  })
  const job = await createOutcomeJob(prisma, context, {
    originThreadId: thread.id, leadAgentId: lead.id, title: 'Review the source', outcome: 'A report',
  })
  return { organization, alice, bob, origin, source, thread, lead, specialist, context, job }
}

databaseTest('an owner can read a job and reply that used the same shared agents as discovery', async () => {
  await withJob(async (prisma, f) => {
    const organizationId = f.organization.id, userId = f.alice.id, teamId = f.origin.teamId
    const membership = { organizationId_userId: { organizationId, userId } }
    await prisma.organizationMember.update({ where: membership, data: { role: 'owner' } })
    const unbound = await prisma.agent.create({ data: {
      organizationId, ownerUserId: f.bob.id, teamId, name: 'Research', visibility: 'team', parentAgentId: f.lead.id,
    } })
    const discovered = await listAgentsForUser(prisma, userId, organizationId, teamId, true, false, f.context)
    const basis = discovered.map(agent => ({ scopeType: 'agent', scopeId: agent.id }))
    assert(basis.some(scope => scope.scopeId === unbound.id))
    const eligible = await listAgentsForUser(prisma, userId, organizationId, teamId, true, false, f.context,
      { topLevelOnly: true })
    assert(eligible.some(agent => agent.id === f.lead.id))
    assert(!eligible.some(agent => agent.id === unbound.id))
    const run = await prisma.run.create({ data: { agentId: f.lead.id, threadId: f.thread.id,
      basisScopes: { create: basis.map(scope => ({ ...scope, organizationId })) } } })
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: { rootRunId: run.id } })
    const read = () => getOutcomeJobRecord(prisma, f.context, f.job.id)
    const replyVisible = async () => viewerSatisfiesBasis(basis, await resolveDisclosureViewer(
      prisma, organizationId, userId, { teamId, sourceActor: f.context, requiredScopes: basis }))
    assert.equal(await replyVisible(), true)
    assert.equal((await read()).requesterUserId, userId)
    await prisma.agent.update({ where: { id: unbound.id }, data: { visibility: 'private' } })
    assert.equal(await replyVisible(), false, 'ownership does not open another person’s private agent')
    await assert.rejects(read(), { statusCode: 404 })
    await prisma.agent.update({ where: { id: unbound.id }, data: { visibility: 'team' } })
    await prisma.organizationMember.update({ where: membership, data: { role: 'admin' } })
    assert.equal((await read()).id, f.job.id)
    await prisma.organizationMember.update({ where: membership, data: { role: 'member' } })
    assert.equal(await replyVisible(), false)
    await assert.rejects(read(), { statusCode: 404 })
    const asUoa = async (organizationRole: string, teamIds: string[]) => viewerSatisfiesBasis(basis,
      await resolveDisclosureViewer(prisma, organizationId, userId, { teamId, requiredScopes: basis,
        liveEntitlements: { kind: 'uoa', userId, organizationId, organizationRole, teamIds, teamRoles: {} } }))
    assert.equal(await asUoa('owner', [teamId]), true, 'current UOA role wins over the local role')
    assert.equal(await asUoa('member', [teamId]), false)
    assert.equal(await asUoa('owner', []), false, 'ownership cannot replace team membership')
  })
})

databaseTest('revoked source and run provenance hide artifacts while the origin job remains visible', async () => {
  await withJob(async (prisma, f) => {
    const run = await prisma.run.create({ data: { agentId: f.lead.id, threadId: f.thread.id } })
    await prisma.runBasisScope.create({ data: {
      runId: run.id, organizationId: f.organization.id, scopeType: 'channel', scopeId: f.source.id,
    } })
    const sensitive = ['https://example.test/private-basis', 'https://example.test/private-run']
    await prisma.outcomeJobArtifact.createMany({ data: [
      { outcomeJobId: f.job.id, organizationId: f.organization.id, kind: 'external',
        resourceId: sensitive[0]!, summary: 'Private basis summary',
        disclosureBasis: [{ scopeType: 'channel', scopeId: f.source.id }] },
      { outcomeJobId: f.job.id, organizationId: f.organization.id, kind: 'external',
        resourceId: sensitive[1]!, summary: 'Private run summary', producedByRunId: run.id },
    ] })
    const cardRun = await prisma.run.create({ data: { agentId: f.lead.id, threadId: f.thread.id } })
    const cardMessage = await prisma.message.create({ data: {
      threadId: f.thread.id, agentId: f.lead.id, role: 'assistant', content: 'Review this setup.',
    } })
    const card = await prisma.agentCard.create({ data: {
      organizationId: f.organization.id, channelId: f.origin.id, threadId: f.thread.id,
      messageId: cardMessage.id, agentId: f.lead.id, runId: cardRun.id,
      spec: {}, respondentUserIds: [f.alice.id],
    } })
    const revision = await prisma.outcomeJobSetupRevision.create({ data: {
      outcomeJobId: f.job.id, revision: 1, approvalCardId: card.id, proposedByRunId: run.id,
      approvedAt: new Date(), approvedByUserId: f.alice.id,
      proposal: { scope: { resourceRefs: [], allowedActions: ['Research'], audience: { kind: 'private' } },
        budget: { currency: 'USD', maxTokens: 10000 }, proposedAgents: [], deliverables: ['Private plan'],
        members: [{ coordinatorAgentId: f.lead.id, specialistAgentId: f.specialist.id,
          purpose: 'Private proposal purpose', lifetime: 'job_only' }] },
    } })
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: {
      currentSetupRevisionId: revision.id, approvedSetupRevisionId: revision.id,
    } })
    await prisma.outcomeJobSpecialist.create({ data: {
      outcomeJobId: f.job.id, organizationId: f.organization.id, setupRevisionId: revision.id,
      coordinatorAgentId: f.lead.id, specialistAgentId: f.specialist.id,
      purpose: 'Private proposal purpose', lifetime: 'job_only', targetOwnerUserId: f.alice.id,
    } })
    const before = await getOutcomeJobRecord(prisma, f.context, f.job.id)
    assert.equal(before.artifacts.length, 2)
    assert(before.setup)
    assert.equal((await loadOutcomeJobGraph(prisma, f.context, f.job.id)).edges.length, 1)
    await prisma.channelMember.delete({ where: { channelId_userId: {
      channelId: f.source.id, userId: f.alice.id,
    } } })
    const after = await getOutcomeJobRecord(prisma, f.context, f.job.id)
    assert.equal(after.id, f.job.id)
    assert.equal(after.originThreadId, f.thread.id)
    assert.equal(after.title, 'Review the source')
    assert.deepEqual(after.artifacts, [])
    assert.equal(after.setup, undefined)
    const graph = await loadOutcomeJobGraph(prisma, f.context, f.job.id)
    assert.deepEqual(graph.edges, [])
    assert.equal(JSON.stringify(graph).includes('Private proposal purpose'), false)
    for (const secret of [...sensitive, 'Private basis summary', 'Private run summary',
      'Private plan', 'Private proposal purpose']) {
      assert.equal(JSON.stringify(after).includes(secret), false)
    }
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: { rootRunId: run.id } })
    await assert.rejects(getOutcomeJobRecord(prisma, f.context, f.job.id), { statusCode: 404 })
    await assert.rejects(loadOutcomeJobGraph(prisma, f.context, f.job.id), { statusCode: 404 })
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: { rootRunId: null } })
    await prisma.agent.update({ where: { id: f.lead.id }, data: { visibility: 'private' } })
    await assert.rejects(getOutcomeJobRecord(prisma, f.context, f.job.id), { statusCode: 404 })
    await assert.rejects(loadOutcomeJobGraph(prisma, f.context, f.job.id), { statusCode: 404 })
  })
})

databaseTest('save affordance follows ordinary lead edit authority enforced by the save service', async () => {
  await withJob(async (prisma, f) => {
    const run = await prisma.run.create({ data: { agentId: f.lead.id, threadId: f.thread.id } })
    const message = await prisma.message.create({ data: {
      threadId: f.thread.id, agentId: f.lead.id, role: 'assistant', content: 'Review this team.',
    } })
    const card = await prisma.agentCard.create({ data: {
      organizationId: f.organization.id, channelId: f.origin.id, threadId: f.thread.id,
      messageId: message.id, agentId: f.lead.id, runId: run.id, spec: {}, respondentUserIds: [f.alice.id],
    } })
    const revision = await prisma.outcomeJobSetupRevision.create({ data: {
      outcomeJobId: f.job.id, revision: 1, approvalCardId: card.id,
      approvedAt: new Date(), approvedByUserId: f.alice.id,
      proposal: { scope: { resourceRefs: [], allowedActions: ['Research'], audience: { kind: 'private' } },
        budget: { currency: 'USD', maxTokens: 10000 }, proposedAgents: [], deliverables: ['Report'],
        members: [{ coordinatorAgentId: f.lead.id, specialistAgentId: f.specialist.id,
          purpose: 'Check the source.', lifetime: 'job_only' }] },
    } })
    await prisma.outcomeJob.update({ where: { id: f.job.id }, data: {
      currentSetupRevisionId: revision.id, approvedSetupRevisionId: revision.id, status: 'completed',
    } })
    await prisma.outcomeJobSpecialist.create({ data: {
      outcomeJobId: f.job.id, organizationId: f.organization.id, setupRevisionId: revision.id,
      coordinatorAgentId: f.lead.id, specialistAgentId: f.specialist.id,
      purpose: 'Check the source.', lifetime: 'job_only', targetOwnerUserId: f.alice.id,
    } })
    const visible = await getOutcomeJobRecord(prisma, f.context, f.job.id)
    assert(visible.setup)
    assert.equal(visible.canSaveTeam, false)
    await assert.rejects(saveOutcomeJobTeam(prisma, f.context, f.job.id), {
      code: 'OUTCOME_JOB_SAVE_PERMISSION_REQUIRED',
    })
    await prisma.agent.update({ where: { id: f.lead.id }, data: { ownerUserId: f.alice.id } })
    const editable = await getOutcomeJobRecord(prisma, f.context, f.job.id)
    assert.equal(editable.canSaveTeam, true)
    const saved = await saveOutcomeJobTeam(prisma, f.context, f.job.id)
    assert.equal(saved.savedLeadAgentId, f.lead.id)
    assert.equal((await getOutcomeJobRecord(prisma, f.context, f.job.id)).canSaveTeam, false)
  })
})
