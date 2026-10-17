import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createAgentRecord } from '../src/agent-create.js'
import { DELIVERY_MANAGER_BLUEPRINT } from '../src/global-agent-blueprints.js'
import { ensureGlobalAgentBootstrap } from '../src/global-agent-bootstrap.js'
import { createOutcomeJob } from '../src/outcome-jobs.js'
import { createLocalPrincipals } from './local-principal-fixture.js'
import { saveOutcomeJobTeam } from '../src/outcome-job-save-team.js'

const databaseTest = process.env['DATABASE_URL'] ? test : test.skip

databaseTest('saving a Manager job retains an ordinary private team without starting work', async () => {
  const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
  delete process.env.UOA_CONFIG_URL
  delete process.env.UOA_DOMAIN
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `saved-outcome-${randomUUID()}` } })
  const user = await prisma.user.create({ data: {
    email: `saved-outcome-${randomUUID()}@example.test`, displayName: 'Outcome owner',
  } })
  await createLocalPrincipals(prisma, organization.id, [user.id])
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Saved outcome project',
  } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Saved outcome team' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'owner' } })
  const context = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  try {
    const front = await createAgentRecord(prisma, {
      organizationId: organization.id, ownerUserId: user.id, teamId: team.id,
      name: 'Assistant', role: 'assistant', visibility: 'private',
    })
    assert(front.homeChannelId)
    const thread = await prisma.thread.create({ data: { channelId: front.homeChannelId } })
    const manager = await ensureGlobalAgentBootstrap(prisma, {
      blueprint: DELIVERY_MANAGER_BLUEPRINT, organizationId: organization.id, teamId: team.id, userId: user.id,
    })
    const specialist = await createAgentRecord(prisma, {
      organizationId: organization.id, ownerUserId: user.id, teamId: team.id, name: 'Researcher', role: 'researcher',
      visibility: 'private', systemPrompt: 'Find evidence and return cited findings.',
    })
    const job = await createOutcomeJob(prisma, context, {
      originThreadId: thread.id, leadAgentId: manager.agentId, title: 'Research',
      outcome: 'Private one-off source detail that must not enter reusable instructions.',
    })
    const revision = await prisma.outcomeJobSetupRevision.create({ data: {
      outcomeJobId: job.id, revision: 1, approvedAt: new Date(), approvedByUserId: user.id,
      proposal: { scope: { resourceRefs: [], allowedActions: ['Research'], audience: { kind: 'private' } },
        budget: { currency: 'USD', maxTokens: 10000 }, proposedAgents: [], deliverables: ['Research summary'],
        members: [{ coordinatorAgentId: manager.agentId, specialistAgentId: specialist.id,
          purpose: 'Find and check evidence.', lifetime: 'job_only' }] },
    } })
    await prisma.outcomeJob.update({ where: { id: job.id }, data: {
      approvedSetupRevisionId: revision.id, currentSetupRevisionId: revision.id, status: 'completed',
    } })
    await prisma.outcomeJobSpecialist.create({ data: {
      outcomeJobId: job.id, organizationId: organization.id, setupRevisionId: revision.id,
      coordinatorAgentId: manager.agentId, specialistAgentId: specialist.id,
      purpose: 'Find and check evidence.', lifetime: 'job_only', targetOwnerUserId: user.id,
    } })
    const [first, retry] = await Promise.all([
      saveOutcomeJobTeam(prisma, context, job.id), saveOutcomeJobTeam(prisma, context, job.id),
    ])
    assert(first.savedLeadAgentId)
    assert.equal(first.savedLeadAgentId, retry.savedLeadAgentId)
    assert.notEqual(first.savedLeadAgentId, manager.agentId)
    const saved = await prisma.agent.findUniqueOrThrow({ where: { id: first.savedLeadAgentId } })
    assert.equal(saved.systemManaged, false)
    assert.equal(saved.ownerUserId, user.id)
    assert.equal(saved.visibility, 'private')
    assert.equal(saved.systemPrompt?.includes(job.outcome), false)
    const edges = await prisma.agentSpecialist.findMany({ where: { organizationId: organization.id } })
    assert.equal(edges.length, 1)
    assert.equal(edges[0]!.coordinatorAgentId, saved.id)
    assert.equal(edges[0]!.specialistAgentId, specialist.id)
    assert.equal(await prisma.run.count({ where: { agent: { organizationId: organization.id } } }), 0,
      'saving configuration must not start any run')
    assert.equal(await prisma.agentTrigger.count({ where: { agentId: { in: [saved.id, specialist.id] } } }), 0,
      'saving a team must not activate recurring work')
    assert.equal((await prisma.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })).leadAgentId, manager.agentId,
      'historical job accountability must remain unchanged')
  } finally {
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
  }
})
