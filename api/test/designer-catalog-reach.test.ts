import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadAgentToolCatalogForActor } from '@nessie/mcp-manage'
import { cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('designer metadata preserves entitled connectors and denies sibling teams even to administrators', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma)
  t.after(async () => { await cleanupWaitingCard(prisma, seed); await prisma.$disconnect() })
  const siblingProject = await prisma.project.create({ data: { organizationId: seed.organization.id, name: 'Sibling' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'Sibling' } })
  await prisma.project.update({ where: { id: siblingProject.id }, data: { teamId: sibling.id } })
  for (const teamId of [seed.team.id, sibling.id]) {
    await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: seed.user.id } },
      create: { teamId, userId: seed.user.id, role: 'member' }, update: {} })
  }
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: seed.organization.id,
    name: `reach-${randomUUID()}`, label: 'Synthetic app', description: '', protocol: 'http',
    authMethod: 'none', authConfig: {}, defaultTransportConfig: {}, createdBy: seed.user.id } })
  const cases = [
    ['own-personal', 'user', seed.user.id], ['foreign-personal', 'user', randomUUID()],
    ['selected-team', 'team', seed.team.id], ['sibling-team', 'team', sibling.id],
    ['organization', 'organization', seed.organization.id],
    ['selected-inactive', 'team', seed.team.id], ['selected-explicit', 'team', seed.team.id],
  ] as const
  for (const [name, scopeType, scopeId] of cases) {
    const instance = await prisma.mcpServerInstance.upsert({
      where: { catalogEntryId_scopeType_scopeId: { catalogEntryId: catalog.id, scopeType, scopeId } },
      create: { organizationId: seed.organization.id, catalogEntryId: catalog.id, scopeType, scopeId,
        lifecycleState: 'active', installedBy: seed.user.id }, update: {},
    })
    await prisma.toolRegistryEntry.create({ data: { organizationId: seed.organization.id,
      scopeKey: instance.id, mcpInstanceId: instance.id, handlerKind: 'mcp', source: 'mcp_remote',
      toolId: `mcp:${instance.id}:${name}`, label: name, description: name, overview: name,
      enabled: name !== 'selected-inactive', status: 'active',
      metadata: { requiresExplicitGrant: name === 'selected-explicit' } } })
  }
  await prisma.toolRegistryEntry.create({ data: { organizationId: seed.organization.id,
    scopeKey: 'orphan', handlerKind: 'mcp', source: 'mcp_remote', toolId: 'orphan:tool',
    label: 'orphan-private-metadata', description: 'Unscoped', overview: 'Unscoped' } })
  for (const role of ['member', 'owner'] as const) {
    const catalogue = await loadAgentToolCatalogForActor(prisma, {
      ...seed.actorContext, actor: { ...seed.actorContext.actor, roles: [role] },
    })
    const labels = [...catalogue.togglable, ...catalogue.restricted].filter((row) => row.kind === 'connector').map((row) => row.label)
    assert.deepEqual(labels.sort(), ['organization', 'own-personal', 'selected-explicit', 'selected-inactive', 'selected-team'])
  }
  const autonomous = { ...seed.actorContext,
    actor: { actorType: 'agent' as const, actorId: seed.agent.id, roles: [] },
    actionContext: { requestId: 'autonomous-catalogue' },
  }
  const scope = { agentKind: 'shared' as const, channelId: seed.channel.id, selectedTeamId: seed.team.id }
  const machine = await loadAgentToolCatalogForActor(prisma, autonomous, scope)
  assert.deepEqual([...machine.togglable, ...machine.restricted].filter((row) => row.kind === 'connector')
    .map((row) => row.label).sort(), ['organization', 'selected-explicit', 'selected-inactive', 'selected-team'])
  assert.ok(machine.restricted.some((row) => row.label === 'selected-inactive' && row.restriction === 'app_tool_inactive'))
  assert.ok(machine.restricted.some((row) => row.label === 'selected-explicit' && row.restriction === 'explicit_grant'))
  const invalid = await loadAgentToolCatalogForActor(prisma, autonomous, { ...scope, channelId: randomUUID() })
  assert.equal([...invalid.togglable, ...invalid.restricted].filter((row) => row.kind === 'connector').length, 0)
  const missing = await loadAgentToolCatalogForActor(prisma, {
    ...seed.actorContext, tenant: { organizationId: seed.organization.id },
  })
  assert.equal([...missing.togglable, ...missing.restricted].filter((row) => row.kind === 'connector').length, 0)
  assert.ok(missing.togglable.some((row) => row.key === 'web_search'))
  await prisma.organization.update({ where: { id: seed.organization.id }, data: { externalOrgId: 'org-uoa' } })
  await assert.rejects(loadAgentToolCatalogForActor(prisma, {
    ...seed.actorContext, actor: { ...seed.actorContext.actor, roles: [] },
  }), /live authority cannot be verified/)
})
