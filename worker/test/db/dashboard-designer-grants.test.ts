import assert from 'node:assert/strict'
import { PrismaClient, type Prisma } from '@prisma/client'
import {
  DASHBOARD_DESIGNER_BLUEPRINT, DELIVERY_MANAGER_BLUEPRINT, ensureBuiltinToolRegistered,
  ensureGlobalAgent, listAgentToolPolicyTargets,
} from '@nessie/team-admin'
import {
  getDeepWaterAgentAccess, getIntegrationPluginManifest, setAgentToolPolicyForRegistryEntry,
  setDeepWaterAgentAccess,
} from '@nessie/mcp-manage'
import { deepWaterBundleMarkerKey } from '@nessie/runtime'
import { runDatabaseTest } from './support.js'
import { seedScope } from '../../test-harness/pipeline.js'

runDatabaseTest('designer protected Browser and team DeepWater grants survive bootstrap and revoke exactly', async () => {
  const prisma = new PrismaClient()
  const scope = await seedScope(prisma, 'dashboard-protected-grants')
  try {
    const agentId = await ensureGlobalAgent(prisma, DASHBOARD_DESIGNER_BLUEPRINT, scope.organizationId)
    const otherId = await ensureGlobalAgent(prisma, DELIVERY_MANAGER_BLUEPRINT, scope.organizationId)
    const targets = await listAgentToolPolicyTargets(prisma, scope.organizationId, scope.userId, scope.teamId)
    assert(targets.some((target) => target.id === agentId), 'existing Access target list must include the designer')
    assert(!targets.some((target) => target.id === otherId), 'other global agents remain immutable')
    const baseline = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    assert.notEqual((baseline.toolPolicy as Record<string, boolean>).browser_open, true)
    assert.notEqual((baseline.toolPolicy as Record<string, boolean>).deep_water_run_update, true)

    await ensureBuiltinToolRegistered(prisma, scope.organizationId, 'browser_open')
    const browser = await prisma.toolRegistryEntry.findFirstOrThrow({
      where: { organizationId: scope.organizationId, toolId: 'browser_open', handlerKind: 'builtin' },
    })
    const browserInput = { agentId, organizationId: scope.organizationId, actorUserId: scope.userId,
      actorTeamId: scope.teamId, toolRegistryEntryId: browser.id }
    await assert.rejects(() => setAgentToolPolicyForRegistryEntry(prisma, {
      ...browserInput, agentId: otherId, enabled: true,
    }), /not an editable tool-policy target/)
    await setAgentToolPolicyForRegistryEntry(prisma, { ...browserInput, enabled: true })

    const product = await prisma.integratedProduct.findUniqueOrThrow({ where: { slug: 'deep-water' } })
    assert(product.mcpCatalogEntryId)
    const instance = await prisma.mcpServerInstance.create({ data: {
      organizationId: scope.organizationId, catalogEntryId: product.mcpCatalogEntryId,
      installedBy: scope.userId, scopeType: 'team', scopeId: scope.teamId,
      lifecycleState: 'active', requiresExplicitToolGrant: true,
    } })
    const tools = getIntegrationPluginManifest('deep-water')!.mcp!.tools
    const entries = await Promise.all(tools.map(({ name, inputSchema }) => prisma.toolRegistryEntry.create({ data: {
      organizationId: scope.organizationId, scopeKey: instance.id, toolId: `mcp:${instance.id}:${name}`,
      label: name, description: `Dashboard research fixture ${name}`, overview: `Dashboard research fixture ${name}`,
      handlerKind: 'mcp', mcpInstanceId: instance.id, metadata: { requiresExplicitGrant: true },
      inputSchema: (inputSchema ?? {}) as Prisma.InputJsonObject, transportConfig: { toolName: name },
    } })))
    const researchInput = { agentId, organizationId: scope.organizationId, teamId: scope.teamId }
    await setDeepWaterAgentAccess(prisma, { ...researchInput, enabled: true })
    await ensureGlobalAgent(prisma, DASHBOARD_DESIGNER_BLUEPRINT, scope.organizationId)
    const configured = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    const policy = configured.toolPolicy as Record<string, boolean>
    assert.equal(policy.browser_open, true)
    assert.equal(policy.deep_water_run_update, true)
    assert.equal(policy[deepWaterBundleMarkerKey(scope.teamId)], true)
    assert(entries.every((entry) => policy[entry.id] === true))
    assert.equal(await prisma.toolGrant.count({ where: { agentId, state: 'allowed' } }), tools.length)
    const access = await getDeepWaterAgentAccess(prisma, { ...researchInput, userId: scope.userId })
    assert.equal(access.sharedAgents.find((target) => target.agentId === agentId)?.enabled, true,
      'DeepWater Agents with access must expose the same durable bundle')

    await setDeepWaterAgentAccess(prisma, { ...researchInput, enabled: false })
    await setAgentToolPolicyForRegistryEntry(prisma, { ...browserInput, enabled: false })
    await ensureGlobalAgent(prisma, DASHBOARD_DESIGNER_BLUEPRINT, scope.organizationId)
    const revokedAgent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    const revoked = revokedAgent.toolPolicy as Record<string, boolean>
    assert.notEqual(revoked.browser_open, true)
    assert.notEqual(revoked.deep_water_run_update, true)
    assert.notEqual(revoked[deepWaterBundleMarkerKey(scope.teamId)], true)
    assert(entries.every((entry) => revoked[entry.id] !== true))
    assert.equal(await prisma.toolGrant.count({ where: { agentId, state: 'denied' } }), tools.length)
    assert.equal(revoked.dashboard_delta_apply, true, 'revocation preserves ordinary designer tools')
  } finally {
    await prisma.organization.deleteMany({ where: { id: scope.organizationId } })
    await prisma.user.deleteMany({ where: { id: scope.userId } })
    await prisma.$disconnect()
  }
})
