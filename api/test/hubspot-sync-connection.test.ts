import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { HubSpotSyncConnectSchema } from '@nessie/schemas'
import { CustomerProviderError } from '../src/services/comms/customer-provider.js'
import { HubSpotHttpError } from '../src/services/comms/hubspot-request.js'
import { connectSync, disconnectSync, syncProviders, syncSettings } from '../src/services/hubspot-sync/configuration.js'
import { HubSpotSyncError } from '../src/services/hubspot-sync/protocol.js'
import { resolveSyncScope } from '../src/services/hubspot-sync/scope.js'
import { startSyncRun } from '../src/services/hubspot-sync/runs.js'
import { registerHubSpotSyncRoutes } from '../src/routes/hubspot-sync.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ring, withSyncFixture } from './hubspot-sync-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const key = 'personal-fixture-key-with-enough-length'
const bearer = 'derived-fixture-bearer'
const body = HubSpotSyncConnectSchema.parse({
  source: 'personal_access_key', personalAccessKey: key, dedicatedScopeConfirmed: true,
})
const access = { accessToken: bearer, portalId: '12345', expiresAt: Date.now() + 3_600_000 }
dbTest('a personal connection probes the derived bearer and resolves its encrypted key for subsequent use', async () =>
  withSyncFixture(async (f) => {
    const noDelegation = async () => { throw new Error('Provider construction must not delegate a tool call.') }
    const deps = { ...f.deps, deepCrm: { ...f.deps.deepCrm, identity: {
      appCredentialHeaders: () => ({}), humanToolCallHeaders: noDelegation,
      agentToolCallHeaders: noDelegation, listCallHeaders: noDelegation,
      subjectToolCallHeaders: () => { throw new Error('Provider construction must not sign a tool call.') },
    } }, resolvePersonalKey: async (input: string) => {
      assert.equal(input, key)
      return access
    }, probeConnection: async (input: string) => {
      assert.equal(input, bearer)
      return '12345'
    } }
    await connectSync(deps, f.scope, body)
    const scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    const ref = scope.connection!.connectionRef
    assert.ok(ref.startsWith('secret_hubspot_sync_personal_'))
    assert.equal(await createMcpSecretResolver(f.prisma, ring).resolve(ref), key)
    const stored = await f.prisma.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
    assert.ok(!JSON.stringify(stored).includes(key))
    assert.ok(!JSON.stringify(await syncSettings(deps, f.actor)).includes(key))
    await syncProviders({ ...deps, providers: undefined }, scope)
    await assert.rejects(syncProviders({ ...deps, providers: undefined,
      resolvePersonalKey: async () => ({ ...access, portalId: 'other-portal' }) }, scope),
    (error: unknown) => error instanceof HubSpotSyncError && error.code === 'HUBSPOT_PORTAL_MISMATCH')
    await disconnectSync(deps, scope)
    assert.equal(await createMcpSecretResolver(f.prisma, ring).resolve(ref), null)
  }),
)
dbTest('an exchanged portal mismatch leaves the existing connection untouched', async () =>
  withSyncFixture(async (f) => {
    await assert.rejects(connectSync({ ...f.deps, resolvePersonalKey: async () => ({
      ...access, portalId: 'other-portal',
    }) }, f.scope, body), (error: unknown) =>
      error instanceof HubSpotSyncError && error.code === 'HUBSPOT_PORTAL_MISMATCH')
    const current = await f.prisma.hubspotSyncConnection.findUniqueOrThrow({ where: { id: f.connection.id } })
    assert.deepEqual(current, f.connection)
  }),
)
dbTest('the saved direct bearer reference resolves through the standard secret store', async () =>
  withSyncFixture(async (f) => {
    await connectSync(f.deps, f.scope, { source: 'token', accessToken: key, dedicatedScopeConfirmed: true })
    const scope = await resolveSyncScope(f.prisma, f.actor, f.team.id)
    assert.equal(await createMcpSecretResolver(f.prisma, ring).resolve(scope.connection!.connectionRef), key)
    await disconnectSync(f.deps, scope)
  }),
)
dbTest('connection refusals preserve the prior credential, configuration and active run, and name the right repair',
  async () => withSyncFixture(async (f) => {
    const run = await startSyncRun(f.deps, f.scope)
    const deps = {
      prisma: f.prisma, encryptionKeyRing: ring, requireActorContext: () => f.actor,
      config: { integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
      sharedModelClient: null, allowedCorsOrigins: new Set(['https://app.example.test']),
      parseHeaderValue: (value: unknown) => value,
      isJsonContentType: (request: { headers: Record<string, string> }) =>
        request.headers['content-type']?.includes('application/json'),
    } as unknown as RouteDeps
    let refusal: Error = new HubSpotHttpError(401)
    let secretWrites = 0
    const prisma = f.prisma.$extends({ query: { mcpOAuthSecret: { create: async ({ args, query }) => {
      secretWrites++
      return query(args)
    } } } }) as unknown as typeof f.prisma
    const app = Fastify()
    registerHubSpotSyncRoutes(app, deps, { ...f.deps, prisma, resolvePersonalKey: async () => access,
      probeConnection: async () => { throw refusal } })
    try {
      const beforeRun = await f.prisma.hubspotSyncRun.findUniqueOrThrow({ where: { id: run.id } })
      for (const [status, code] of [[401, 'HUBSPOT_RECONNECT_REQUIRED'], [403, 'HUBSPOT_SCOPE_REQUIRED'],
        [429, 'HUBSPOT_RATE_LIMITED']] as const) {
        refusal = new HubSpotHttpError(status, status === 429 ? 17 : undefined)
        const response = await app.inject({ method: 'POST', url: `/api/hubspot-sync/${f.team.id}/connection`,
          headers: { origin: 'https://app.example.test' }, payload: body })
        assert.equal(response.statusCode, 502)
        assert.equal(response.json().error.code, code)
        if (status === 429) assert.equal(response.headers['retry-after'], '17')
        assert.ok(!response.body.includes(key))
      }
      refusal = new CustomerProviderError('UNAUTHORIZED', 'A different CRM denied access.')
      const unrelated = await app.inject({ method: 'POST', url: `/api/hubspot-sync/${f.team.id}/connection`,
        headers: { origin: 'https://app.example.test' }, payload: body })
      assert.equal(unrelated.json().error.code, 'CRM_UNAUTHORIZED')
      assert.deepEqual(await f.prisma.hubspotSyncConnection.findUniqueOrThrow({ where: { id: f.connection.id } }),
        f.connection)
      assert.deepEqual(await f.prisma.hubspotSyncRun.findUniqueOrThrow({ where: { id: run.id } }), beforeRun)
      assert.equal(secretWrites, 0)
    } finally { await app.close() }
  }),
)
