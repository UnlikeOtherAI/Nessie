import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { McpClientManager, McpConnectionId } from '@nessie/mcp-client'
import type { ManagerFactory } from '@nessie/mcp-manage'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { withGitHubCiConnection } from '../src/services/github-ci-connection.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const seed = async (role: 'owner' | 'member' = 'owner') => {
  const prisma = new PrismaClient()
  const id = randomUUID()
  await prisma.organization.create({ data: { id, name: 'GitHub CI fixture' } })
  await prisma.user.create({ data: { id } })
  await prisma.organizationMember.create({ data: { organizationId: id, userId: id, role } })
  const teams = []
  for (const name of ['Followed', 'Sibling']) {
    const project = await prisma.project.create({ data: { organizationId: id, name } })
    const team = await prisma.team.create({ data: { projectId: project.id, name } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: id, role: 'admin' } })
    teams.push(team)
  }
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: id, name: 'github',
    label: 'GitHub', description: '', protocol: 'http', authMethod: 'bearer', authConfig: { method: 'bearer' },
    status: 'published', moderationState: 'approved', createdBy: id,
    defaultTransportConfig: { transport: 'http', url: 'https://8.8.8.8/mcp' } } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId: id,
    catalogEntryId: catalog.id, scopeType: 'team', scopeId: teams[0]!.id, installedBy: id,
    lifecycleState: 'active' } })
  await prisma.mcpServerCredentialOverride.create({ data: { instanceId: instance.id,
    principalType: 'user', principalId: id, credentialRef: 'secret_fixture_original' } })
  const authority = createLocalHumanAuthorityFixture(prisma)
  const actor = (team = teams[0]!) => authority.prepare(AuthorizedActionContextSchema.parse({
    actor: { actorId: id, actorType: 'user', roles: [role] },
    tenant: { organizationId: id, teamId: team.id, projectId: team.projectId },
    actionContext: { requestId: randomUUID() },
  }))
  let opened = 0
  let called = 0
  let closed = 0
  let duringCall = async () => {}
  const managerFactory: ManagerFactory = () => ({
    open: async () => { opened++; return 'fixture' as McpConnectionId },
    listTools: async () => ['search_repositories', 'search_pull_requests'].map(name => ({ name })),
    callTool: async () => {
      called++; await duringCall(); return { content: [{ type: 'text', text: 'private result' }] }
    },
    close: async () => { closed++ }, closeAll: async () => {},
  }) as unknown as McpClientManager
  return { prisma, id, teams, instance, actor, managerFactory,
    secretResolver: { resolve: async (ref: string) => ref },
    duringCall: (action: () => Promise<void>) => { duringCall = action },
    counts: () => ({ opened, called, closed }),
    close: async () => {
      await prisma.organization.delete({ where: { id } })
      await prisma.user.delete({ where: { id } })
      await prisma.$disconnect()
    },
  }
}

databaseTest('GitHub CI uses the current selected team even for an organisation owner', async () => {
  const f = await seed()
  try {
    const sibling = await withGitHubCiConnection({ ...f, actor: await f.actor(f.teams[1]) })
    assert.equal(sibling.connection.status, 'disconnected')
    assert.deepEqual(f.counts(), { opened: 0, called: 0, closed: 0 })
    const result = await withGitHubCiConnection({ ...f, actor: await f.actor() },
      call => call('search_pull_requests', { query: 'repo:owner/repo is:open status:failure' }))
    assert.equal(result.connection.status, 'ready')
    assert.deepEqual(result.result?.content, [{ type: 'text', text: 'private result' }])
    assert.deepEqual(f.counts(), { opened: 1, called: 1, closed: 1 })
  } finally { await f.close() }
})

databaseTest('a disconnected team opens the Nessie-reviewed GitHub listing even when the public feed owns its slug', async () => {
  const f = await seed()
  const rollback = new Error('Roll back test catalogue')
  try {
    const actor = await f.actor(f.teams[1])
    await assert.rejects(f.prisma.$transaction(async tx => {
      // Keep this simulated public catalogue invisible to other suites sharing the database.
      const existing = await tx.mcpCatalogEntry.findFirst({ where: {
        organizationId: null, name: 'nessie-github', nessieAppKind: 'connector', nessieAppRetiredAt: null,
      } })
      const official = existing ?? await tx.mcpCatalogEntry.create({ data: {
        organizationId: null, name: 'nessie-github', slug: null, label: 'GitHub', description: '',
        protocol: 'http', authMethod: 'bearer', authConfig: { method: 'bearer' }, status: 'published',
        moderationState: 'approved', visibility: 'public', nessieAppKind: 'connector', trustLevel: 'verified',
        createdBy: f.id, defaultTransportConfig: { transport: 'http', url: 'https://api.githubcopilot.com/mcp/' },
      } })
      const result = await withGitHubCiConnection({ ...f, prisma: tx as PrismaClient, actor })
      assert.equal(result.connection.status, 'disconnected')
      assert.equal(result.connection.appPath, '/admin/apps/' + (official.slug ?? official.id) + '?connect=true')
      assert.deepEqual(f.counts(), { opened: 0, called: 0, closed: 0 })
      throw rollback
    }, { timeout: 20_000 }), error => error === rollback)
  } finally { await f.close() }
})

for (const change of ['connection', 'credential', 'membership'] as const) {
  databaseTest('GitHub CI discards in-flight results after a change to ' + change, async () => {
    const f = await seed(change === 'membership' ? 'member' : 'owner')
    try {
      f.duringCall(async () => {
        if (change === 'connection') await f.prisma.mcpServerInstance.update({ where: { id: f.instance.id },
          data: { lifecycleState: 'paused' } })
        if (change === 'credential') await f.prisma.mcpServerCredentialOverride.updateMany({
          where: { instanceId: f.instance.id }, data: { credentialRef: 'secret_fixture_successor' } })
        if (change === 'membership') await f.prisma.teamMember.deleteMany({
          where: { teamId: f.teams[0]!.id, userId: f.id } })
      })
      await assert.rejects(withGitHubCiConnection({ ...f, actor: await f.actor() },
        call => call('search_pull_requests', {})))
      assert.deepEqual(f.counts(), { opened: 1, called: 1, closed: 1 })
    } finally { await f.close() }
  })
}
