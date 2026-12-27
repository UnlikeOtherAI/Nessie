import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { randomUUID } from 'node:crypto'
import { CFO_BLUEPRINT, CFO_SLUG, getGlobalAgentBlueprint } from '../src/global-agent-blueprints.js'
import { mutateAgentToolPolicy } from '../src/agent-tool-policy.js'
import { ensureGlobalAgent } from '../src/global-agent-bootstrap.js'

test('CFO uses ordinary defaults and normal explicit grants', () => {
  assert.equal(getGlobalAgentBlueprint(CFO_SLUG), CFO_BLUEPRINT)
  assert.deepEqual(CFO_BLUEPRINT.toolPolicy, {})
  assert.equal(CFO_BLUEPRINT.home, 'per_user_dm')
  assert.equal(CFO_BLUEPRINT.allowsSelfTriggers, false)
  assert.equal(CFO_BLUEPRINT.runLimits, undefined, 'new CFO agents have no automatic technical caps')
  assert.deepEqual(CFO_BLUEPRINT.identityToolIds, [])
  for (const tool of BUILTIN_TOOL_DEFINITIONS.filter((entry) => entry.requiresExplicitGrant)) {
    assert.equal(CFO_BLUEPRINT.toolPolicy[tool.id], undefined)
  }
})

test('CFO instructions name only tools that exist and no internal address', () => {
  const prompt = CFO_BLUEPRINT.buildSystemPrompt({} as never)
  const known = new Set(BUILTIN_TOOL_DEFINITIONS.map((entry) => entry.id))
  const named = [...prompt.matchAll(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g)].map((match) => match[0])
  assert.deepEqual(named, ['mail_send_to_finance'])
  for (const id of named) assert.equal(known.has(id), true, id)
  assert.doesNotMatch(prompt, /\/api\//)
  assert.match(prompt, /no tool that reads or changes them/)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('CFO bootstrap preserves explicit grants without introducing financial tool bans', async (t) => {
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
  assert.deepEqual(agent.toolPolicy, {})
  assert.equal(agent.runLimits, null, 'fresh persisted CFO limits are unset')
  const explicitLimits = { maxTokens: 125000, maxIterations: 12 }
  await prisma.agent.update({ where: { id }, data: { runLimits: explicitLimits } })
  const granted = await mutateAgentToolPolicy(prisma, {
    agentId: id, organizationId: organization.id,
    update: (policy) => ({ ...policy, browser_open: true, workflow_run: true }),
  })
  assert.equal(granted.toolPolicy.browser_open, true, 'the normal grant writer accepts CFO')
  assert.equal(granted.toolPolicy.workflow_run, true)
  await ensureGlobalAgent(prisma, CFO_BLUEPRINT, organization.id)
  const reloaded = await prisma.agent.findUniqueOrThrow({ where: { id } })
  assert.equal((reloaded.toolPolicy as Record<string, boolean>).browser_open, true, 'bootstrap preserves grants')
  assert.notEqual((reloaded.toolPolicy as Record<string, boolean>).workflow_run, false,
    'normal blueprint defaults do not impose a financial workflow ban')
  assert.deepEqual(reloaded.runLimits, explicitLimits, 'bootstrap preserves explicitly stored technical caps')
  assert.equal(await prisma.agent.count({
    where: { organizationId: organization.id, systemSlug: 'cfo' },
  }), 1)
})
