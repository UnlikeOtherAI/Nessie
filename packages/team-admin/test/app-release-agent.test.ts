import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { APP_RELEASE_AGENT_BLUEPRINT, APP_RELEASE_AGENT_SLUG } from '../src/app-release-agent.js'
import { getGlobalAgentBlueprint, listGlobalAgentBlueprints } from '../src/global-agent-blueprints.js'
import { ensureGlobalAgent } from '../src/global-agent-bootstrap.js'
import { mutateAgentToolPolicy } from '../src/agent-tool-policy.js'
import { isDmAddressableSystemAgent } from '../src/agent-record.js'

test('app release specialist is discoverable without granting protected tools or human identity', () => {
  assert.equal(getGlobalAgentBlueprint(APP_RELEASE_AGENT_SLUG), APP_RELEASE_AGENT_BLUEPRINT)
  assert.equal(listGlobalAgentBlueprints().filter((entry) => entry.slug === APP_RELEASE_AGENT_SLUG).length, 1)
  assert.deepEqual(APP_RELEASE_AGENT_BLUEPRINT.identityToolIds, [])
  assert.equal(APP_RELEASE_AGENT_BLUEPRINT.home, 'per_user_dm')
  assert.equal(isDmAddressableSystemAgent({
    agentKind: 'shared', systemManaged: true, systemSlug: APP_RELEASE_AGENT_SLUG,
  }), true)
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((entry) => entry.requiresExplicitGrant)) {
    assert.notEqual(APP_RELEASE_AGENT_BLUEPRINT.toolPolicy[tool.id], true, tool.id)
  }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('release bootstrap is idempotent, organisation-isolated and preserves revocation', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const organizations = await Promise.all([0, 1].map(() => prisma.organization.create({
    data: { name: `release-test-${randomUUID()}` },
  })))
  t.after(async () => {
    const organizationId = { in: organizations.map((entry) => entry.id) }
    await prisma.agent.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
  })
  const first = organizations[0]!.id
  const second = organizations[1]!.id
  const agentId = await ensureGlobalAgent(prisma, APP_RELEASE_AGENT_BLUEPRINT, first)
  const otherAgentId = await ensureGlobalAgent(prisma, APP_RELEASE_AGENT_BLUEPRINT, second)
  assert.notEqual(agentId, otherAgentId)
  assert.equal(await ensureGlobalAgent(prisma, APP_RELEASE_AGENT_BLUEPRINT, first), agentId)
  await mutateAgentToolPolicy(prisma, {
    agentId, organizationId: first, update: (policy) => ({ ...policy, browser_open: true }),
  })
  await ensureGlobalAgent(prisma, APP_RELEASE_AGENT_BLUEPRINT, first)
  const granted = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  assert.equal((granted.toolPolicy as Record<string, boolean>).browser_open, true)
  await mutateAgentToolPolicy(prisma, {
    agentId, organizationId: first, update: (policy) => ({ ...policy, browser_open: false }),
  })
  await ensureGlobalAgent(prisma, APP_RELEASE_AGENT_BLUEPRINT, first)
  const revoked = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  assert.equal((revoked.toolPolicy as Record<string, boolean>).browser_open, false)
  await assert.rejects(mutateAgentToolPolicy(prisma, {
    agentId, organizationId: second, update: () => ({ browser_open: true }),
  }))
  const untouched = await prisma.agent.findUniqueOrThrow({ where: { id: otherAgentId } })
  assert.deepEqual(untouched.toolPolicy, {})
})
