import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { LearningConfigurationBodySchema, type AuthorizedActionContext } from '@nessie/schemas'
import { readLearningConfiguration, writeLearningConfiguration } from '../src/services/learning-configuration.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('configuration validates explicit personal/shared ownership and processor consent', () => {
  assert.equal(LearningConfigurationBodySchema.safeParse({ scope: 'personal', teamId: randomUUID(),
    mode: 'remember', processorId: null }).success, true)
  assert.equal(LearningConfigurationBodySchema.safeParse({ scope: 'shared', teamId: null,
    mode: 'remember', processorId: null }).success, false)
  assert.equal(LearningConfigurationBodySchema.safeParse({ scope: 'personal', teamId: null,
    mode: 'remember', processorId: 'unknown-provider' }).success, false)
})

databaseTest('private cutover stays personal, shared changes require management and missing identity never enables learning', async () => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Learning configuration fixture' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Fixture' } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@configuration.test`, displayName: 'Fixture' } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, name: 'Learning fixture' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, projectId: project.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), teamId: team.id } }
  try {
    const initial = await readLearningConfiguration(prisma, actor, agent.id, 'personal', team.id)
    assert.equal(initial.configuration.mode, 'legacy')
    assert.equal(initial.identityReady, false)
    const personal = { scope: 'personal' as const, teamId: team.id, mode: 'disabled' as const, processorId: null }
    await writeLearningConfiguration(prisma, actor, agent.id, personal)
    assert.equal((await readLearningConfiguration(prisma, actor, agent.id, 'personal', team.id)).configuration.mode, 'disabled')
    await assert.rejects(writeLearningConfiguration(prisma, actor, agent.id, { ...personal, mode: 'remember' }),
      /captured_uoa_identity_required/u)
    await assert.rejects(writeLearningConfiguration(prisma, actor, agent.id, { ...personal, processorId: 'jina' }),
      /MEMORY_PROCESSOR_REQUIRES_LEARNING/u)
    const shared = { ...personal, scope: 'shared' as const, teamId: team.id }
    await assert.rejects(writeLearningConfiguration(prisma, actor, agent.id, shared), /MEMORY_CONFIGURATION_DENIED/u)
    await assert.rejects(readLearningConfiguration(prisma, actor, agent.id, 'shared', randomUUID()), /SELECT_MEMORY_TEAM/u)
    const identityActor = { ...actor, actionContext: { ...actor.actionContext, uoaIdentity: {
      subject: 'external-subject', organizationId: 'external-organization', teamId: 'external-team', tokenVersion: 1 } } }
    const view = await readLearningConfiguration(prisma, identityActor, agent.id, 'shared', team.id)
    assert.equal(view.externalTeamId, 'external-team')
    assert.notEqual(view.externalTeamId, team.id)
    assert.equal(view.canManage, false)
    const admin = { ...actor, actor: { ...actor.actor, roles: ['admin'] } }
    await writeLearningConfiguration(prisma, admin, agent.id, shared)
    const rows = await prisma.learningCohort.findMany({ where: { organizationId: org.id } })
    assert.equal(rows.length, 2)
    assert.equal(rows.find(row => row.scope === 'personal')?.userId, user.id)
    assert.equal(rows.find(row => row.scope === 'shared')?.userId, null)
    assert.ok(rows.every(row => row.mode === 'disabled' && row.processorId === null))
  } finally {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
