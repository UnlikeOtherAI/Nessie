import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  APP_CONNECT_ERROR_CODES,
  AppConnectError,
  connectApp,
  createInstance,
  getStoreApp,
  listStoreApps,
  MCP_INSTANCE_ERROR_CODES,
  McpInstanceError,
} from '../src/index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A built-in app's connection is its caller's own account on the connector
 * it lists, read through the Connected accounts predicate: the caller's own,
 * in the selected team, and nobody else's.
 */
databaseTest('a built-in app reads connected only for the caller with the account, in that team', async () => {
  const p = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherUserId = randomUUID()
  const catalogEntryId = randomUUID()
  try {
    await p.organization.create({ data: { id: organizationId, name: `builtin-${organizationId}` } })
    await p.user.createMany({ data: [userId, otherUserId].map((id) => ({
      id, displayName: 'Fixture person', email: `${id}@test.local`,
    })) })
    await p.organizationMember.createMany({ data: [
      { organizationId, userId, role: 'member' }, { organizationId, userId: otherUserId, role: 'member' },
    ] })
    const teams: string[] = []
    for (const label of ['first', 'second']) {
      const project = await p.project.create({ data: { organizationId, name: label } })
      const team = await p.team.create({ data: { projectId: project.id, name: label } })
      await p.teamMember.createMany({ data: [{ teamId: team.id, userId }, { teamId: team.id, userId: otherUserId }] })
      teams.push(team.id)
    }
    const [first, second] = teams as [string, string]
    // Instance-wide, as the seed writes it; the name is unique to this run.
    await p.mcpCatalogEntry.create({ data: {
      id: catalogEntryId, organizationId: null, createdBy: userId, name: `builtin-${catalogEntryId}`,
      label: 'Fixture Gmail', description: 'Fixture built-in app', protocol: 'http', authMethod: 'oauth2',
      authConfig: { method: 'oauth2' }, visibility: 'public', status: 'published', moderationState: 'approved',
      distribution: 'builtin', defaultTransportConfig: { transport: 'builtin', integration: 'google-workspace' },
    } })
    const account = await p.commsConnection.create({ data: {
      organizationId, teamId: first, ownerUserId: userId, provider: 'google',
      externalTenantId: 'google', externalUserId: 'person@example.com', status: 'active',
    } })
    const actor = (actorId: string, teamId: string): AuthorizedActionContext => ({
      tenant: { organizationId, teamId },
      actor: { actorType: 'user', actorId, roles: ['member'] }, actionContext: {},
    } as unknown as AuthorizedActionContext)
    const listed = async (actorId: string, teamId: string) =>
      (await listStoreApps(p, actor(actorId, teamId), { installed: true })).apps
        .find((app) => app.id === catalogEntryId)

    const own = await listed(userId, first)
    assert.equal(own?.connectionCount, 1)
    assert.equal(own?.state, 'connected')
    assert.equal(own?.integrationPath, '/admin/apps/integrations/google-workspace')
    const detail = await getStoreApp(p, actor(userId, first), catalogEntryId)
    assert.equal(detail?.connectionCount, 1)
    assert.equal(detail?.integrationPath, '/admin/apps/integrations/google-workspace')
    // Nothing is an instance: no connector account appears on the app page.
    assert.deepEqual(detail?.connections, [])

    // Its Connect is the Integrations page; the store's connect and the installer both refuse it.
    await assert.rejects(connectApp({ prisma: p, actorContext: actor(userId, first),
      oauth: { callbackUrl: 'https://nessie.test/callback' } },
    { identifier: catalogEntryId, scopeType: 'user', scopeId: userId }), (error: unknown) =>
      error instanceof AppConnectError && error.code === APP_CONNECT_ERROR_CODES.BUILTIN_APP)
    await assert.rejects(createInstance(p, actor(userId, first), { catalogEntryId, scopeType: 'user',
      scopeId: userId }), (error: unknown) =>
      error instanceof McpInstanceError && error.code === MCP_INSTANCE_ERROR_CODES.BUILTIN_APP)
    assert.equal(await p.mcpServerInstance.count({ where: { catalogEntryId } }), 0)

    // Another person, or the same person in another team, has no account here.
    assert.equal(await listed(otherUserId, first), undefined)
    assert.equal(await listed(userId, second), undefined)
    const elsewhere = await getStoreApp(p, actor(userId, second), catalogEntryId)
    assert.equal(elsewhere?.connectionCount, 0)
    assert.equal(elsewhere?.state, 'available')
    assert.equal(elsewhere?.integrationPath, '/admin/apps/integrations/google-workspace')

    // A sign-in that lapsed still names the account, with its own state; a disconnected one is gone.
    await p.commsConnection.update({ where: { id: account.id }, data: { status: 'needs_reauthorization' } })
    assert.equal((await listed(userId, first))?.state, 'auth_expired')
    await p.commsConnection.update({ where: { id: account.id }, data: { status: 'disconnected' } })
    assert.equal(await listed(userId, first), undefined)
  } finally {
    await p.mcpCatalogEntry.deleteMany({ where: { id: catalogEntryId } })
    await p.organization.deleteMany({ where: { id: organizationId } })
    await p.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
    await p.$disconnect()
  }
})
