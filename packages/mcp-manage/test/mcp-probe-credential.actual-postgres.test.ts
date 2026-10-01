import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { encryptWithKeyRing, toEncryptionKeyRing, AT_REST_SECRET_PURPOSE } from '@nessie/runtime'
import type { McpClientManager, McpToolDescriptor } from '@nessie/mcp-client'
import type { McpTransportConfig } from '@nessie/schemas'

import { discoverAppCapabilities } from '../src/apps/app-capabilities.js'
import { recordAppHealth } from '../src/apps/app-health.js'
import { probeConnection, resolveProbeTransport } from '../src/mcp-instance-probe.js'
import { healthcheckInstance, testInstance } from '../src/mcp-instance-testing.js'
import { callInstanceTool, resolveInstanceMcpTransport } from '../src/mcp-instance-call.js'
import { createPgSecretResolver, createPgSecretStore } from '../src/mcp-oauth-secret-store.js'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const descriptors: McpToolDescriptor[] = [{ name: 'fixture_probe', description: 'Private fixture capability',
  inputSchema: { type: 'object', properties: {} } }]
const fakeManager = (input: {
  open?: (spec: Parameters<McpClientManager['open']>[0]) => Promise<string>
  listTools?: () => Promise<McpToolDescriptor[]>
  close?: () => Promise<void>
  closeAll?: () => Promise<void>
} = {}): McpClientManager => ({
  open: input.open ?? (async () => 'original-probe-connection'),
  listTools: input.listTools ?? (async () => descriptors),
  callTool: async () => ({ content: [{ type: 'text', text: 'ORIGINAL-TEARDOWN-RESULT-SENTINEL' }] }),
  serverCapabilities: () => ({ resources: true, prompts: false }),
  listResources: async () => [{ uri: 'fixture:private-resource' }],
  listPrompts: async () => assert.fail('An unadvertised listing must not be sent.'),
  close: input.close ?? (async () => undefined),
  closeAll: input.closeAll ?? (async () => undefined),
}) as unknown as McpClientManager

test('actual selected probe credentials keep their original private epoch through every capability read',
  { timeout: 180_000 }, async (t) => withSharedTeamFixture(async (f) => {
    const store = createPgSecretStore(f.db, 'original-probe-fixture-only')
    const resolver = createPgSecretResolver(f.db, 'original-probe-fixture-only')
    const own = { organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const connection = () => f.run(0, 0, async () => {
      const entry = await f.db.mcpCatalogEntry.create({ data: { ...own, dataKind: 'TEAM_CATALOG_ENTRY',
        ownerUserId: f.people[0]!.id, createdBy: f.people[0]!.id, name: `probe-${randomUUID()}`,
        label: 'Original private probe', description: 'Controlled provider', protocol: 'http',
        authMethod: 'bearer', authConfig: { method: 'bearer' }, status: 'published', visibility: 'private',
        defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
      const ref = await store.put({ accessToken: 'ORIGINAL-PROBE-CREDENTIAL-SENTINEL' })
      const instance = await f.db.mcpServerInstance.create({ data: { ...own, catalogEntryId: entry.id,
        scopeType: 'user', scopeId: f.people[0]!.id, credentialRef: ref,
        installedBy: f.people[0]!.id, lifecycleState: 'active' } })
      return { entry, instance, ref }
    })
    await t.test('unadmitted probe and capability readers refuse before creating a provider', async () => {
      let factories = 0
      const factory = () => { factories += 1; return fakeManager() }
      const transport = { transport: 'http' as const, url: 'https://93.184.216.34/mcp' }
      await assert.rejects(probeConnection(transport, factory), TeamScopeError)
      await assert.rejects(discoverAppCapabilities(transport, { managerFactory: factory }), TeamScopeError)
      assert.equal(factories, 0)
    })
    await t.test('actual owner probe and advertised listings use a frozen original transport and always close', async () => {
      const current = await connection()
      let closes = 0, closeAll = 0, opens = 0
      const managerFactory = () => fakeManager({
        open: async (spec) => {
          opens += 1
          assert.equal(spec.transport, 'http')
          if (spec.transport === 'http') {
            assert.equal(spec.headers?.['Authorization'], 'Bearer ORIGINAL-PROBE-CREDENTIAL-SENTINEL')
            assert.equal(typeof spec.fetchImpl, 'function')
          }
          return 'original-probe-connection'
        },
        close: async () => { closes += 1 }, closeAll: async () => { closeAll += 1 },
      })
      await f.run(0, 0, async () => {
        const transport = await resolveProbeTransport(current.instance, current.entry, resolver)
        assert.ok(Object.isFrozen(transport))
        if ('headers' in transport) assert.ok(Object.isFrozen(transport.headers))
        assert.equal((await probeConnection(transport, managerFactory)).toolCount, 1)
        const discovery = await discoverAppCapabilities(transport, { managerFactory })
        assert.equal(discovery.initializationSuccessful, true)
        assert.equal(discovery.toolCount, 1); assert.equal(discovery.resourceCount, 1)
        assert.equal(discovery.promptCount, 0)
        assert.equal((await healthcheckInstance(f.db, own.organizationId, current.instance.id,
          { probeUserId: f.people[0]!.id, secretResolver: resolver, managerFactory })).healthy, true)
        assert.equal((await f.db.mcpServerInstance.findUniqueOrThrow({ where: { id: current.instance.id } }))
          .healthLastCheckedAt, null)
      })
      assert.equal(opens, 3); assert.equal(closes, 3); assert.equal(closeAll, 3)
    })
    await t.test('copying a credential transport or changing its original human grants no provider effect', async () => {
      const current = await connection()
      const transport = await f.run(0, 0, () => resolveProbeTransport(current.instance, current.entry, resolver))
      let factories = 0, secrets = 0
      const factory = () => { factories += 1; return fakeManager() }
      await f.run(0, 0, () => assert.rejects(probeConnection({ ...transport }, factory), TeamScopeError))
      for (const [team, person] of [[0, 1], [1, 0]] as const) await f.run(team, person, async () => {
        await assert.rejects(probeConnection(transport, factory), TeamScopeError)
        await assert.rejects(resolveProbeTransport(current.instance, current.entry,
          { resolve: async () => { secrets += 1; return 'REFUSED-PROBE-SENTINEL' } }), TeamScopeError)
      })
      assert.equal(factories, 0); assert.equal(secrets, 0)
    })
    await t.test('a changed byte epoch during tools/list cannot update lifecycle or project its late tools', async () => {
      const current = await connection(), reached = deferred(), release = deferred()
      let closed = 0
      const pending = f.run(0, 0, () => testInstance(f.db, own.organizationId, current.instance.id, {
        probeUserId: f.people[0]!.id, secretResolver: resolver,
        managerFactory: () => fakeManager({ listTools: async () => {
          reached.resolve(); await release.promise; return descriptors
        }, close: async () => { closed += 1 } }),
      }))
      const refused = assert.rejects(pending, TeamScopeError)
      try {
        await Promise.race([reached.promise, pending])
        const encrypted = encryptWithKeyRing(toEncryptionKeyRing('original-probe-fixture-only'),
          AT_REST_SECRET_PURPOSE.mcpOauth, JSON.stringify({ accessToken: 'REPLACEMENT-PROBE-BYTES-SENTINEL' }))
        await f.run(0, 0, () => f.db.mcpOAuthSecret.update({ where: { ref: current.ref }, data: encrypted }))
      } finally { release.resolve() }
      await refused
      assert.equal(closed, 1)
      const stored = await f.fixture.mcpServerInstance.findUniqueOrThrow({ where: { id: current.instance.id } })
      assert.equal(stored.lifecycleState, 'active'); assert.equal(stored.healthLastCheckedAt, null)
      assert.deepEqual(stored.discoveredTools, [])
      assert.equal(await f.fixture.toolRegistryEntry.count({ where: { organizationId: own.organizationId,
        toolId: `mcp:${current.instance.id}:fixture_probe` } }), 0)
    })
    await t.test('retiring selected bytes during teardown refuses every late connection result', async () => {
      for (const reader of ['probe', 'capabilities', 'tool'] as const) {
        const current = await connection(), reached = deferred(), release = deferred()
        let closes = 0, closeAll = 0
        const managerFactory = () => fakeManager({ close: async () => {
          closes += 1; reached.resolve(); await release.promise
        }, closeAll: async () => { closeAll += 1 } })
        const pending = f.run(0, 0, async () => {
          if (reader === 'tool') {
            const resolved = await resolveInstanceMcpTransport(f.db, current.instance.id, {
              userId: f.people[0]!.id, organizationId: own.organizationId,
            }, resolver)
            assert.ok(resolved?.originalCredentialUse)
            return callInstanceTool({ transport: resolved.transport,
              originalCredentialUse: resolved.originalCredentialUse,
              toolName: 'fixture_probe', args: {}, managerFactory })
          }
          const transport = await resolveProbeTransport(current.instance, current.entry, resolver)
          return reader === 'probe' ? probeConnection(transport, managerFactory)
            : discoverAppCapabilities(transport, { managerFactory })
        })
        const refused = assert.rejects(pending, TeamScopeError)
        try {
          await Promise.race([reached.promise, pending])
          const encrypted = encryptWithKeyRing(toEncryptionKeyRing('original-probe-fixture-only'),
            AT_REST_SECRET_PURPOSE.mcpOauth, JSON.stringify({ accessToken: 'RETIRED-DURING-TEARDOWN-SENTINEL' }))
          await f.run(0, 0, () => f.db.mcpOAuthSecret.update({ where: { ref: current.ref }, data: encrypted }))
        } finally { release.resolve() }
        await refused
        assert.equal(closes, 1); assert.equal(closeAll, 1)
      }
    })
    await t.test('provider failure prose is neither returned nor persisted as shared health', async () => {
      const current = await connection()
      await f.run(0, 0, async () => {
        const transport: McpTransportConfig = await resolveProbeTransport(current.instance, current.entry, resolver)
        const result = await discoverAppCapabilities(transport, { managerFactory: () => fakeManager({
          open: async () => { throw new Error('PRIVATE-PROVIDER-ERROR-SENTINEL') },
        }) })
        assert.equal(result.error, 'MCP_CAPABILITY_DISCOVERY_FAILED')
        assert.equal(JSON.stringify(result).includes('PRIVATE-PROVIDER-ERROR-SENTINEL'), false)
        let persisted: unknown
        const healthWriter = { mcpServerHealth: { upsert: async (input: unknown) => { persisted = input } } }
        await recordAppHealth(healthWriter as unknown as Parameters<typeof recordAppHealth>[0], current.entry.id,
        { ...result, error: 'PRIVATE-PROVIDER-ERROR-SENTINEL' })
        assert.equal(JSON.stringify(persisted).includes('PRIVATE-PROVIDER-ERROR-SENTINEL'), false)
      })
    })
  }))
