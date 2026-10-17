import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, McpServerScopeType } from '@nessie/schemas'
import { getStoreApp, listLockedStoreApps, listStoreApps } from '../src/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

for (const role of ['owner', 'member'] as const) {
  databaseTest(`Apps connection projections stay in the selected team for a both-entitled ${role}`, async () => {
    const p = new PrismaClient()
    const organizationId = randomUUID()
    const userId = randomUUID()
    const otherUserId = randomUUID()
    try {
      await p.organization.create({ data: { id: organizationId, name: `apps-${organizationId}` } })
      await p.user.createMany({ data: [userId, otherUserId].map((id) => ({
        id, displayName: 'Fixture person', email: `${id}@test.local`,
      })) })
      await p.organizationMember.createMany({ data: [
        { organizationId, userId, role }, { organizationId, userId: otherUserId, role: 'member' },
      ] })
      await p.organizationPrincipal.createMany({ data: [userId, otherUserId].map((id) => ({
        organizationId, userId: id, uoaSub: null,
      })) })
      const catalog = async (label: string) => p.mcpCatalogEntry.create({ data: {
        organizationId, createdBy: userId, name: `${label}-${organizationId}`, label,
        description: 'Fixture app', protocol: 'http', authMethod: 'none',
        visibility: 'public', status: 'published', moderationState: 'approved', locked: true,
      } })
      const common = await catalog('Common app')
      const siblingOnly = await catalog('Second-team app')
      const connect = async (catalogEntryId: string, scopeType: McpServerScopeType, scopeId: string,
        label: string) => {
        const instance = await p.mcpServerInstance.create({ data: {
          catalogEntryId, organizationId, scopeType, scopeId, installedBy: userId, lifecycleState: 'active',
        } })
        await p.toolRegistryEntry.create({ data: {
          organizationId, scopeKey: instance.id, toolId: `mcp:${instance.id}:fixture`,
          label, description: label, overview: label, handlerKind: 'mcp', mcpInstanceId: instance.id,
          inputSchema: { type: 'object' }, transportConfig: { toolName: 'fixture' },
        } })
        return instance.id
      }
      const places = []
      for (const label of ['first', 'second']) {
        const project = await p.project.create({ data: { organizationId, name: label } })
        const team = await p.team.create({ data: { projectId: project.id, name: label } })
        await p.project.update({ where: { id: project.id }, data: { teamId: team.id } })
        const channel = await p.channel.create({ data: {
          organizationId, projectId: project.id, teamId: team.id, label, slug: `${label}-${organizationId}`,
        } })
        await p.teamMember.create({ data: { teamId: team.id, userId } })
        await p.projectMember.create({ data: { projectId: project.id, userId } })
        await p.channelMember.create({ data: { channelId: channel.id, userId } })
        const instanceIds = []
        for (const [scopeType, scopeId] of [
          ['team', team.id], ['project', project.id], ['channel', channel.id],
        ] as const) instanceIds.push(await connect(common.id, scopeType, scopeId, `${label}-${scopeType}`))
        const agent = await p.agent.create({ data: {
          organizationId, teamId: team.id, ownerUserId: userId, name: `${label} helper`,
        } })
        places.push({ teamId: team.id, projectId: project.id, instanceIds, agentId: agent.id })
      }
      const [first, second] = places
      assert.ok(first && second)
      const personal = await connect(common.id, 'user', userId, 'Personal capability')
      await connect(common.id, 'user', otherUserId, 'Other person capability')
      await connect(siblingOnly.id, 'team', second.teamId, 'Second-team only')
      const pa = await p.agent.create({ data: {
        organizationId, name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
        surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user',
      } })
      const actor = (teamId?: string): AuthorizedActionContext => ({
        tenant: { organizationId, teamId, projectId: second.projectId },
        actor: { actorType: 'user', actorId: userId, roles: [role] }, actionContext: {},
      } as unknown as AuthorizedActionContext)

      for (const place of places) {
        const context = actor(place.teamId)
        const expectedIds = [...place.instanceIds, personal].sort()
        const detail = await getStoreApp(p, context, common.id)
        assert.ok(detail)
        assert.deepEqual(detail.connections.map((connection) => connection.id).sort(), expectedIds)
        assert.deepEqual(detail.capabilities.tools.map((tool) => tool.name).sort(),
          [`${place === first ? 'first' : 'second'}-channel`, `${place === first ? 'first' : 'second'}-project`,
            `${place === first ? 'first' : 'second'}-team`, 'Personal capability'].sort())
        if (role === 'owner') {
          assert.deepEqual(detail.agentsWithAccess.map((agent) => agent.agentId).sort(), [place.agentId, pa.id].sort())
        }
        const list = await listStoreApps(p, context, { installed: true })
        assert.equal(list.apps.find((app) => app.id === common.id)?.connectionCount, 4)
        assert.equal(list.apps.some((app) => app.id === siblingOnly.id), place === second)
        const locked = await listLockedStoreApps(p, context)
        assert.equal(locked.apps.find((app) => app.id === common.id)?.connectionCount, 4)
        assert.equal(locked.apps.find((app) => app.id === siblingOnly.id)?.connectionCount, place === second ? 1 : 0)
      }
      const unselected = await getStoreApp(p, actor(), common.id)
      assert.deepEqual(unselected?.connections.map((connection) => connection.id), [personal])
      assert.ok(!unselected?.agentsWithAccess.some((agent) => places.some((place) => place.agentId === agent.agentId)))
    } finally {
      await p.organization.deleteMany({ where: { id: organizationId } })
      await p.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
      await p.$disconnect()
    }
  })
}
