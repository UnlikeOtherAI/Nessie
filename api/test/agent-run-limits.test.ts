import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  CreateAgentBodySchema,
  UpdateAgentBodySchema,
} from '../src/contracts/agents.js'
import {
  createAgentRecord,
  updateAgentRecord,
} from '../src/services/agent-management.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

test('customer agent contract accepts an exact credit default', () => {
  const parsed = UpdateAgentBodySchema.safeParse({ defaultRunCreditCap: '0.000001' })
  assert.equal(parsed.success, true)
  assert.equal(parsed.success ? parsed.data.defaultRunCreditCap : null, '0.000001')
})

test('customer agent contract accepts an explicit null to clear the credit default', () => {
  const parsed = UpdateAgentBodySchema.safeParse({ defaultRunCreditCap: null })
  assert.equal(parsed.success, true)
  assert.equal(parsed.success ? parsed.data.defaultRunCreditCap : undefined, null)
})

test('customer agent contract rejects technical limits and unrepresentable credit values', () => {
  assert.equal(UpdateAgentBodySchema.safeParse({ runLimits: { maxTokens: 0 } }).success, false)
  assert.equal(
    CreateAgentBodySchema.safeParse({ name: 'A', runLimits: { maxCostCents: '200' } }).success,
    false,
  )
  for (const value of ['-1', '1.0000001', '100000000000000', '1e3', 'NaN']) {
    assert.equal(UpdateAgentBodySchema.safeParse({ defaultRunCreditCap: value }).success, false)
  }
})

type Seed = {
  editor: { organizationId: string; userId: string }
  organizationId: string
  projectId: string
  teamId: string
}

const seedTeam = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `run-limits ${randomUUID()}` } })
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: org.id },
  })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  // Editing is authorized against a LIVE membership row now, so the suite needs
  // a real person to do the editing rather than a bare organization id.
  const editor = await prisma.user.create({
    data: { displayName: 'Editor', email: `run-limits-${randomUUID()}@test.local` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'owner', userId: editor.id },
  })
  return {
    editor: { organizationId: org.id, userId: editor.id },
    organizationId: org.id,
    projectId: project.id,
    teamId: team.id,
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  await prisma.agent.deleteMany({ where: { organizationId: seed.organizationId } })
  await prisma.organizationMember.deleteMany({ where: { userId: seed.editor.userId } })
  await prisma.user.deleteMany({ where: { id: seed.editor.userId } })
  await prisma.team.deleteMany({ where: { id: seed.teamId } })
  await prisma.project.deleteMany({ where: { id: seed.projectId } })
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
}

runDatabaseTest('agent credit default round-trip leaves private technical backstops untouched', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  const created = await createAgentRecord(prisma, {
    name: 'Researcher',
    organizationId: seed.organizationId,
    projectId: seed.projectId,
    role: 'assistant',
    defaultRunCreditCap: '2.125',
    runLimits: { maxIterations: 40, maxTokens: 250000 },
    teamId: seed.teamId,
  })
  assert.equal(created.defaultRunCreditCap, '2.125')
  assert.equal('runLimits' in created, false)

  // An unrelated customer edit retains the financial default and technical cap.
  const renamed = await updateAgentRecord(prisma, created.id, seed.editor, {
    name: 'Researcher II',
    organizationId: seed.organizationId,
  })
  assert.equal(renamed?.defaultRunCreditCap, '2.125')

  const replaced = await updateAgentRecord(prisma, created.id, seed.editor, {
    organizationId: seed.organizationId,
    defaultRunCreditCap: '1.5',
  })
  assert.equal(replaced?.defaultRunCreditCap, '1.5')

  // Clearing the customer cap does not clear the private technical cap.
  const cleared = await updateAgentRecord(prisma, created.id, seed.editor, {
    organizationId: seed.organizationId,
    defaultRunCreditCap: null,
  })
  assert.equal(cleared?.defaultRunCreditCap, null)
  const row = await prisma.agent.findUnique({
    where: { id: created.id },
    select: { runLimits: true, defaultRunCreditCap: true },
  })
  assert.deepEqual(row?.runLimits, { maxIterations: 40, maxTokens: 250000 })
  assert.equal(row?.defaultRunCreditCap, null)
})

runDatabaseTest('an agent created without a customer credit default reports none', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })

  const created = await createAgentRecord(prisma, {
    name: 'Default',
    organizationId: seed.organizationId,
    projectId: seed.projectId,
    role: 'assistant',
    teamId: seed.teamId,
  })
  assert.equal(created.defaultRunCreditCap, null)
})
