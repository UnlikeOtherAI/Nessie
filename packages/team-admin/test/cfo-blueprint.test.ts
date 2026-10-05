import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { CFO_BLUEPRINT, CFO_SLUG, getGlobalAgentBlueprint } from '../src/global-agent-blueprints.js'
import { mutateAgentToolPolicy } from '../src/agent-tool-policy.js'
import { ensureGlobalAgent } from '../src/global-agent-bootstrap.js'

test('CFO uses normal grants and confines its bookkeeping runs', () => {
  assert.equal(getGlobalAgentBlueprint(CFO_SLUG), CFO_BLUEPRINT)
  assert.equal(CFO_BLUEPRINT.financialBoundary, 'drafts_only')
  assert.equal(CFO_BLUEPRINT.home, 'per_user_dm')
  assert.equal(CFO_BLUEPRINT.allowsSelfTriggers, false)
  assert.deepEqual(CFO_BLUEPRINT.identityToolIds, [])
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((entry) => entry.requiresExplicitGrant)) {
    assert.equal(CFO_BLUEPRINT.toolPolicy[tool.id], undefined)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('CFO bootstrap persists one confined agent with the specified run limits', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const organization = await prisma.organization.create({ data: { name: `cfo-${randomUUID()}` } })
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
  })
  const id = await ensureGlobalAgent(prisma, CFO_BLUEPRINT, organization.id)
  assert.equal(await ensureGlobalAgent(prisma, CFO_BLUEPRINT, organization.id), id)
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id } })
  assert.equal(agent.systemSlug, 'cfo')
  assert.equal(agent.financialBoundary, 'drafts_only')
  const granted = await mutateAgentToolPolicy(prisma, {
    agentId: id, organizationId: organization.id,
    update: (policy) => ({ ...policy, browser_open: true }),
  })
  assert.equal(granted.toolPolicy.browser_open, true, 'the normal grant writer accepts CFO')
  await ensureGlobalAgent(prisma, CFO_BLUEPRINT, organization.id)
  const reloaded = await prisma.agent.findUniqueOrThrow({ where: { id } })
  assert.equal((reloaded.toolPolicy as Record<string, boolean>).browser_open, true, 'bootstrap preserves grants')
  assert.deepEqual(agent.runLimits, CFO_BLUEPRINT.runLimits)
  assert.equal(await prisma.agent.count({
    where: { organizationId: organization.id, systemSlug: 'cfo' },
  }), 1)
})
