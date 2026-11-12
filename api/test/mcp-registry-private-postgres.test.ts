import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createPgSecretStore, createMcpSecretResolver, protectLegacyInstanceTransports,
  readInstanceTransportConfig, setToolRegistryEntriesStatus } from '@nessie/mcp-manage'
import { registerToolRoutes } from '../src/routes/tools.js'
import { registerMcpInstanceRoutes } from '../src/routes/mcp/instances.js'
import { listToolRegistry } from '../src/services/tool-grants.js'
import { publicInstance } from '../src/routes/mcp/instance-response.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('owner reads and reviews only the selected team and own personal tools; transport reads contain no secrets',
  async () => {
    const prisma = new PrismaClient(), app = Fastify()
    const organizationId = randomUUID(), userId = randomUUID(), otherUserId = randomUUID(), catalogId = randomUUID()
    const teamA = randomUUID(), teamB = randomUUID()
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId: teamA }, actionContext: { requestId: 'mcp-boundary-test' } }
    const secretRefs: string[] = []
    try {
      await prisma.organization.create({ data: { id: organizationId, name: 'MCP boundary fixture' } })
      await prisma.user.createMany({ data: [userId, otherUserId].map(id => ({ id, email: `${id}@example.test` })) })
      await prisma.organizationMember.createMany({ data: [userId, otherUserId].map(id => ({
        organizationId, userId: id, role: id === userId ? 'owner' as const : 'member' as const,
      })) })
      for (const id of [teamA, teamB]) {
        const project = await prisma.project.create({ data: { organizationId, name: id } })
        await prisma.team.create({ data: { id, projectId: project.id, name: id } })
      }
      await prisma.mcpCatalogEntry.create({ data: { id: catalogId, organizationId, name: `fixture-${catalogId}`,
        label: 'Fixture', description: 'Fixture connection', protocol: 'http', authMethod: 'none', authConfig: { method: 'none' },
        defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
        createdBy: userId, ownerUserId: userId } })
      const tools = []
      for (const [scopeType, scopeId] of [['team', teamA], ['team', teamB], ['user', userId], ['user', otherUserId]] as const) {
        const instance = await prisma.mcpServerInstance.create({ data: {
          organizationId, catalogEntryId: catalogId, scopeType, scopeId, installedBy: userId,
          transportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp?secret=query-marker',
            headers: { Authorization: 'Bearer auth-marker', Cookie: 'cookie-marker', 'X-Arbitrary': 'custom-marker' } },
        } })
        const row = await prisma.toolRegistryEntry.create({ data: {
          organizationId, scopeKey: `fixture:${instance.id}`, toolId: `mcp:${instance.id}:read`,
          label: scopeId, description: 'Private fixture tool', handlerKind: 'mcp', source: 'mcp_remote',
          mcpInstanceId: instance.id, enabled: true, status: 'active', inputSchema: { type: 'object' },
        } })
        tools.push({ row, instance })
      }
      registerToolRoutes(app, { prisma, requireActorContext: () => actor, requireOrgAdmin: () => true } as never)
      registerMcpInstanceRoutes(app, { prisma, requireActorContext: () => actor } as never)
      await app.ready()
      const visible = [tools[0]!.row.id, tools[2]!.row.id].sort()
      const rows = await listToolRegistry(prisma, actor)
      assert.deepEqual(rows.filter(row => tools.some(tool => tool.row.id === row.id)).map(row => row.id).sort(), visible)
      const response = await app.inject({ method: 'GET', url: '/api/tools' })
      assert.equal(response.statusCode, 200)
      assert.ok(response.body.includes(tools[0]!.row.toolId))
      assert.ok(!response.body.includes(tools[1]!.row.toolId))
      assert.ok(!response.body.includes(tools[3]!.row.toolId))
      await assert.rejects(setToolRegistryEntriesStatus(prisma, { organizationId, actorContext: actor,
        status: 'disabled', toolRegistryEntryIds: [tools[0]!.row.id, tools[1]!.row.id] }), /Every id/)
      assert.equal((await prisma.toolRegistryEntry.findUniqueOrThrow({ where: { id: tools[0]!.row.id } })).status, 'active')
      await setToolRegistryEntriesStatus(prisma, { organizationId, actorContext: actor,
        status: 'disabled', toolRegistryEntryIds: visible })
      for (const url of ['/api/mcp/instances', `/api/mcp/instances/${tools[0]!.instance.id}`]) {
        const result = await app.inject({ method: 'GET', url })
        assert.equal(result.statusCode, 200)
        assert.ok(!/query-marker|auth-marker|cookie-marker|custom-marker/.test(result.body))
      }
      const ring = { activeVersion: 'fixture', keys: { fixture: 'mcp-fixture-encryption-key-never-production' } }
      const store = createPgSecretStore(prisma, ring, { refPrefix: 'secret_mcp_' })
      // Scoped migration invocation on this fixture's records, avoiding any unrelated database rows.
      const scoped = prisma.$extends({ query: { mcpServerInstance: { findMany: ({ args, query }) =>
        query({ ...args, where: { ...args.where, organizationId } }) } } }) as unknown as PrismaClient
      const migrated = await protectLegacyInstanceTransports(scoped, store)
      assert.equal(migrated.protected, 4)
      assert.equal((await protectLegacyInstanceTransports(scoped, store)).protected, 0)
      for (const tool of tools) {
        const stored = await prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: tool.instance.id } })
        secretRefs.push(stored.transportSecretRef!)
        assert.ok(!JSON.stringify(stored).includes('marker'))
        const privateConfig = await readInstanceTransportConfig(stored, createMcpSecretResolver(prisma, ring))
        assert.deepEqual(privateConfig, tool.instance.transportConfig)
        assert.ok(!JSON.stringify(publicInstance(stored)).includes(stored.transportSecretRef!))
      }
      actor.tenant.teamId = teamB
      const switched = await listToolRegistry(prisma, actor)
      assert.deepEqual(switched.filter(row => tools.some(tool => tool.row.id === row.id)).map(row => row.id).sort(),
        [tools[1]!.row.id, tools[2]!.row.id].sort())
    } finally {
      await app.close()
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
      await prisma.mcpOAuthSecret.deleteMany({ where: { ref: { in: secretRefs } } })
      await prisma.$disconnect()
    }
  })
