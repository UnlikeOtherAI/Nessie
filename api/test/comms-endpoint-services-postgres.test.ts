import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { platformConnectionFixture } from '../../packages/browser-cloud/test/platform-connection-fixture.js'

import { registerCustomerCommsEndpointServiceRoutes } from '../src/routes/customer-comms-endpoint-services.js'
import { metaApp, metaRouteDeps, mutation, withMetaFixture, type MetaFixture } from './comms-meta-fixture.js'

/*
 * A Clients channel's services over HTTP (docs/standards/clients-services.md):
 * the four routes, owner/admin parity, the automatic refusal, and a surface
 * everybody else is told does not exist.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const servicesApp = (fixture: MetaFixture, userId = fixture.memberId, roles: string[] = ['admin']) => {
  const app = metaApp()
  registerCustomerCommsEndpointServiceRoutes(app, metaRouteDeps({ ...fixture, prisma: platformConnectionFixture(fixture.prisma, fixture) }, userId, roles))
  return app
}

const base = (fixture: MetaFixture, endpointId = fixture.facebookEndpointId) =>
  `/api/v1/comms/endpoints/${endpointId}/services`

const lookup = (name = 'Stav objednávky') => ({
  name,
  procedure: 'Open the order list, find the order for this sender and report its status.',
  fields: [{ name: '注文番号', type: 'text', maxLength: 40 }],
  capability: { kind: 'team_browser', origins: ['https://shop.example.com'] },
  effect: 'read',
  identity: 'sender',
})

/** Scoped backing row for the simulated installation provider configuration. */
const withTeamBrowser = async (fixture: MetaFixture) => fixture.prisma.cloudBrowserConnection.create({ data: {
  organizationId: fixture.organizationId, scope: 'team', teamId: fixture.teamId,
  apiKeyRef: `secret_browserbase_${randomUUID()}`, createdByUserId: fixture.memberId,
} })

databaseTest('a manager adds, lists, pauses and deletes a channel\'s services', async () => {
  await withMetaFixture(async (fixture) => {
    await withTeamBrowser(fixture)
    const app = servicesApp(fixture)
    try {
      const empty = await app.inject({ method: 'GET', url: base(fixture) })
      assert.equal(empty.statusCode, 200, empty.body)
      assert.deepEqual(empty.json().data, { services: [] })

      const serviceId = randomUUID()
      const saved = await app.inject(mutation('PUT', `${base(fixture)}/${serviceId}`, lookup()))
      assert.equal(saved.statusCode, 200, saved.body)
      const row = saved.json().data
      assert.deepEqual([row.id, row.approval, row.revision, row.authorized], [serviceId, 'automatic', 0, true])
      assert.deepEqual(row.originsWithoutTeamSignIn, ['https://shop.example.com'])

      const edited = await app.inject(mutation('PUT', `${base(fixture)}/${serviceId}`,
        { ...lookup(), procedure: 'Look the order up in the new shop admin.', approval: 'ask' }))
      assert.deepEqual([edited.json().data.revision, edited.json().data.approval], [1, 'ask'])

      const paused = await app.inject(mutation('PUT', `${base(fixture)}/${serviceId}/pause`, { paused: true }))
      assert.equal(paused.statusCode, 200, paused.body)
      assert.ok(paused.json().data.pausedAt)
      const listed = (await app.inject({ method: 'GET', url: base(fixture) })).json().data.services
      assert.deepEqual(listed.map((service: { id: string }) => service.id), [serviceId])

      const noBody = await app.inject(mutation('DELETE', `${base(fixture)}/${serviceId}`, {}))
      assert.equal(noBody.statusCode, 400, 'removal says so explicitly')
      const removed = await app.inject(mutation('DELETE', `${base(fixture)}/${serviceId}`, { remove: true }))
      assert.equal(removed.statusCode, 200, removed.body)
      assert.deepEqual(removed.json().data, { deleted: true })
      assert.deepEqual((await app.inject({ method: 'GET', url: base(fixture) })).json().data, { services: [] })
    } finally {
      await app.close()
    }
  })
})

databaseTest('saved connector context is live, caller-visible and contains no transport or credential fields', async () => {
  await withMetaFixture(async (fixture) => {
    const { prisma } = fixture
    const entry = await prisma.mcpCatalogEntry.create({ data: {
      organizationId: fixture.organizationId, name: `orders-${randomUUID()}`, slug: `orders-${randomUUID()}`,
      label: 'Orders', displayName: 'Order desk', description: 'Read orders', protocol: 'http', authMethod: 'none',
      status: 'published', visibility: 'public', moderationState: 'approved', createdBy: fixture.memberId,
    } })
    const instance = await prisma.mcpServerInstance.create({ data: {
      organizationId: fixture.organizationId, catalogEntryId: entry.id, scopeType: 'team', scopeId: fixture.teamId,
      installedBy: fixture.memberId, lifecycleState: 'active', credentialRef: 'test-reference-not-a-credential',
      transportConfig: { url: 'https://private-account.example.test/mcp' },
      discoveredTools: [{ name: 'orders_get', inputSchema: { type: 'object' } }],
    } })
    const app = servicesApp(fixture)
    try {
      const serviceId = randomUUID()
      const saved = await app.inject(mutation('PUT', `${base(fixture)}/${serviceId}`, { ...lookup(),
        capability: { kind: 'connector', instanceId: instance.id, toolNames: ['orders_get'] } }))
      assert.equal(saved.statusCode, 200, saved.body)
      assert.deepEqual(saved.json().data.connectorContext, { instanceId: instance.id, appKey: entry.slug,
        appName: 'Order desk', accountName: 'This team' })
      assert(!saved.body.includes('credentialRef') && !saved.body.includes('private-account'))
      await prisma.mcpCatalogEntry.update({ where: { id: entry.id }, data: { displayName: 'Renamed order desk' } })
      const list = async () => (await app.inject({ method: 'GET', url: base(fixture) })).json().data.services[0]
      assert.equal((await list()).connectorContext.appName, 'Renamed order desk')
      const project = await prisma.project.create({ data: { organizationId: fixture.organizationId, name: 'Elsewhere' } })
      const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
      await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeId: otherTeam.id } })
      assert.equal((await list()).connectorContext, null, 'An administrator cannot inspect another selected team')
      await prisma.mcpServerInstance.update({ where: { id: instance.id }, data: { scopeId: fixture.teamId } })
      await prisma.mcpCatalogEntry.update({ where: { id: entry.id }, data: { moderationState: 'hidden' } })
      assert.equal((await list()).connectorContext, null, 'Hidden app names must not survive from an earlier read')
    } finally { await app.close() }
  })
})

databaseTest('owners and admins without the manager grant save ask services, never automatic ones', async () => {
  await withMetaFixture(async (fixture) => {
    await withTeamBrowser(fixture)
    for (const role of ['owner', 'admin']) {
      // The outsider is an organisation admin in the team who holds no grant on the channel.
      const app = servicesApp(fixture, fixture.outsiderId, [role])
      try {
        const asked = await app.inject(mutation('PUT', `${base(fixture)}/${randomUUID()}`,
          { ...lookup(`Ask ${role}`), approval: 'ask' }))
        assert.equal(asked.statusCode, 200, asked.body)
        const automatic = await app.inject(mutation('PUT', `${base(fixture)}/${randomUUID()}`, lookup(`Auto ${role}`)))
        assert.deepEqual([automatic.statusCode, automatic.json().error.code], [409, 'AUTOMATIC_NEEDS_MANAGER'])
        assert.equal((await app.inject({ method: 'GET', url: base(fixture) })).statusCode, 200)
      } finally {
        await app.close()
      }
    }
  })
})

databaseTest('the refusal table: not found, unavailable capability, conflicts and malformed requests', async () => {
  await withMetaFixture(async (fixture, addOrganization) => {
    const other = await addOrganization()
    const number = `+4207${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
    const foreign = await fixture.prisma.commsEndpoint.create({ data: {
      organizationId: other.organizationId, teamId: other.teamId, provider: 'sms', externalAccountId: number,
      label: 'Elsewhere', address: number, status: 'active',
      grants: { create: { userId: other.adminId, role: 'manager', grantedByUserId: other.adminId } },
    } })
    const app = servicesApp(fixture)
    const member = servicesApp(fixture, fixture.outsiderId, ['member'])
    const code = async (response: Promise<{ statusCode: number; json: () => { error?: { code?: string } } }>) => {
      const answered = await response
      return [answered.statusCode, answered.json().error?.code]
    }
    const put = (body: unknown, endpointId = fixture.facebookEndpointId, target = app) =>
      target.inject(mutation('PUT', `${base(fixture, endpointId)}/${randomUUID()}`, body))
    try {
      assert.deepEqual(await code(put(lookup())), [409, 'NO_TEAM_BROWSER'], 'no browser account yet')
      await withTeamBrowser(fixture)
      assert.deepEqual(await code(put(lookup(), fixture.facebookEndpointId, member)), [404, 'NOT_FOUND'],
        'a member without the grant is told the channel does not exist')
      assert.deepEqual(await code(member.inject({ method: 'GET', url: base(fixture) })), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put(lookup(), foreign.id)), [404, 'NOT_FOUND'], 'another organisation\'s channel')
      assert.deepEqual(await code(put(lookup(), randomUUID())), [404, 'NOT_FOUND'])
      assert.deepEqual(await code(put({ ...lookup(), capability: { kind: 'team_browser',
        origins: ['http://shop.example.com'] } })), [400, 'VALIDATION_ERROR'], 'an exact https origin only')
      assert.deepEqual(await code(put({ ...lookup(), extra: true })), [400, 'VALIDATION_ERROR'])
      assert.deepEqual(await code(put({ ...lookup(), capability: { kind: 'connector', instanceId: randomUUID(),
        toolNames: ['order_status'] } })), [409, 'CAPABILITY_UNAVAILABLE'])
      assert.equal((await put(lookup('Dupe'))).statusCode, 200)
      assert.deepEqual(await code(put(lookup('Dupe'))), [409, 'NAME_TAKEN'])
      assert.deepEqual(await code(app.inject(mutation('PUT', `${base(fixture)}/${randomUUID()}/pause`,
        { paused: true }))), [404, 'NOT_FOUND'])
      const foreignOrigin = await app.inject({
        method: 'PUT', url: `${base(fixture)}/${randomUUID()}`,
        headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
        payload: JSON.stringify(lookup()),
      })
      assert.deepEqual([foreignOrigin.statusCode, foreignOrigin.json().error.code], [403, 'ORIGIN_FORBIDDEN'])
    } finally {
      await app.close()
      await member.close()
    }
  })
})
