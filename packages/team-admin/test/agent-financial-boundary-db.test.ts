import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  FinancialBoundaryPermanentError,
  writeAgentFinancialBoundary,
} from '../src/agent-financial-boundary.js'
import { ensureGlobalAgent } from '../src/global-agent-bootstrap.js'
import { listGlobalAgentBlueprints, type GlobalAgentBlueprint } from '../src/global-agent-blueprints.js'

/**
 * The one writer of `agents.financial_boundary`, and the blueprint path that
 * goes through it (docs/standards/financial-boundary.md → "Who writes it"):
 * one way only, idempotent, and a blueprint can confine its agent at boot but
 * never write the boundary back — whatever a later revision of it says.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const blueprintLike = (financialBoundary?: 'drafts_only' | 'none'): GlobalAgentBlueprint => {
  const base = listGlobalAgentBlueprints()[0]
  assert.ok(base)
  return {
    ...base,
    slug: `finance-test-${randomUUID().slice(0, 8)}`,
    ...(financialBoundary ? { financialBoundary } : {}),
  }
}

dbTest('the writer turns the boundary on once and refuses to turn it off', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const organization = await prisma.organization.create({ data: { name: `boundary-writer-${randomUUID()}` } })
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
  })
  const agent = await prisma.agent.create({ data: { name: 'Payables', organizationId: organization.id } })
  assert.equal(agent.financialBoundary, 'none', 'every agent starts unconfined')

  assert.deepEqual(await writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'none' }),
    { changed: false }, 'asking an unconfined agent for none writes nothing')
  assert.deepEqual(await writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'drafts_only' }),
    { changed: true })
  assert.deepEqual(await writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'drafts_only' }),
    { changed: false }, 'idempotent')
  await assert.rejects(writeAgentFinancialBoundary(prisma, { agentId: agent.id, boundary: 'none' }),
    (error: unknown) => error instanceof FinancialBoundaryPermanentError
      && error.code === 'FINANCIAL_BOUNDARY_PERMANENT')
  await assert.rejects(prisma.agent.update({ where: { id: agent.id }, data: { financialBoundary: 'none' } }),
    /FINANCIAL_BOUNDARY_PERMANENT/, 'the database refuses a write from anywhere else')
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agent.id } })).financialBoundary, 'drafts_only')
})

dbTest('a blueprint confines its agent at boot and no later revision writes it back', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const organization = await prisma.organization.create({ data: { name: `boundary-blueprint-${randomUUID()}` } })
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
  })
  const boundaryOf = async (agentId: string) =>
    (await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).financialBoundary

  const unconfined = blueprintLike()
  assert.equal(await boundaryOf(await ensureGlobalAgent(prisma, unconfined, organization.id)), 'none')

  const confined = blueprintLike('drafts_only')
  const agentId = await ensureGlobalAgent(prisma, confined, organization.id)
  assert.equal(await boundaryOf(agentId), 'drafts_only', 'created confined')
  assert.equal(await ensureGlobalAgent(prisma, confined, organization.id), agentId)
  assert.equal(await boundaryOf(agentId), 'drafts_only', 're-asserted at the next boot')

  const { financialBoundary: _dropped, ...revised } = confined
  assert.equal(_dropped, 'drafts_only')
  assert.equal(await ensureGlobalAgent(prisma, revised, organization.id), agentId)
  assert.equal(await boundaryOf(agentId), 'drafts_only', 'a revision without the field never lowers it')
  assert.equal(await ensureGlobalAgent(prisma, { ...confined, financialBoundary: 'none' }, organization.id), agentId)
  assert.equal(await boundaryOf(agentId), 'drafts_only', 'nor does one that says none')
})
