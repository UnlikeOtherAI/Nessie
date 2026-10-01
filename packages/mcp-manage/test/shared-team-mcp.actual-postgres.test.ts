import assert from 'node:assert/strict'
import test from 'node:test'

import { createCatalogEntry } from '../src/mcp-catalog-create.js'
import { canManageEntry, getAccessibleCatalogEntry, isAdminUser } from '../src/mcp-catalog.js'
import { listCatalogEntries } from '../src/mcp-catalog-list.js'
import { createInstance, getInstance, listInstancesVisibleToUser } from '../src/mcp-instances.js'
import { ensureDynamicClient, type SecretStore } from '../src/mcp-oauth.js'
import type { OAuthServerConfig } from '../src/oauth-discovery.js'
import { createPgSecretResolver, createPgSecretStore } from '../src/mcp-oauth-secret-store.js'
import { captureOAuthOriginal, createPgOAuthStateStore, generateState, STATE_TTL_MS } from '../src/mcp-oauth-state.js'
import { storeInstanceSecret } from '../src/instance-secret.js'
import { probeConnection } from '../src/mcp-instance-probe.js'
import { callInstanceTool, resolveInstanceMcpTransport, withInstanceMcpConnection } from '../src/mcp-instance-call.js'
import { createOriginalTeamMcpFetch } from '../src/mcp-security.js'
import { freshTeamAuthority } from '@nessie/runtime'
import type { McpClientManager } from '@nessie/mcp-client'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'

const config = (issuer = 'https://93.184.216.35'): OAuthServerConfig => ({
  issuer, resource: 'https://93.184.216.34/mcp', authorizationEndpoint: `${issuer}/authorize`,
  tokenEndpoint: `${issuer}/token`, registrationEndpoint: `${issuer}/register`, scopesSupported: [],
  supportsS256: true, supportsClientIdMetadataDocument: false, metadataSource: 'metadata',
})
const catalogInput = { name: 'The same connector', label: 'Shared proof connector',
  protocol: 'http' as const, authMethod: 'none' as const, authConfig: { method: 'none' },
  defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } }
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('actual restricted PostgreSQL MCP Team, private owner and original-provider boundaries', { timeout: 180_000 }, async (t) => {
  await withSharedTeamFixture(async (f) => {
    const secretStore = createPgSecretStore(f.db, 'isolated-mcp-fixture-encryption-only')
    const resolver = createPgSecretResolver(f.db, 'isolated-mcp-fixture-encryption-only')
    const entries: { id: string; slug?: string | null }[] = []
    const instances: { id: string }[] = []
    await t.test('same catalogue name and organisation scope create independent Team installs', async () => {
      for (const team of [0, 1] as const) {
        const entry = await f.run(team, 0, () => createCatalogEntry(f.db, f.actor(), catalogInput, { publish: true }))
        entries.push(entry)
        const instance = await f.run(team, 0, () => createInstance(f.db, f.actor(), {
          catalogEntryId: entry.id, scopeType: 'organization', scopeId: f.organization.id,
        }))
        instances.push(instance)
        await f.run(team, 0, async () => {
          assert.deepEqual((await listCatalogEntries(f.db, f.actor())).map((row) => row.id), [entry.id])
          assert.deepEqual((await listInstancesVisibleToUser(f.db, f.organization.id, f.people[0]!.id))
            .map((row) => row.id), [instance.id])
          assert.equal(await isAdminUser(f.db, f.organization.id, f.people[0]!.id), true)
        })
      }
      assert.notEqual(entries[0]!.id, entries[1]!.id)
      assert.notEqual(instances[0]!.id, instances[1]!.id)
      const rows = await f.fixture.mcpCatalogEntry.findMany({
        where: { id: { in: entries.map((entry) => entry.id) } }, select: { slug: true },
      })
      assert.equal(rows[0]!.slug, rows[1]!.slug)
    })
    await t.test('sibling ids and mismatched personal targets are refused before effects', async () => {
      await f.run(0, 0, async () => {
        assert.equal(await getAccessibleCatalogEntry(f.db, f.actor(), entries[1]!.id), null)
        assert.equal(await getInstance(f.db, f.organization.id, instances[1]!.id), null)
        assert.deepEqual(await f.db.$queryRaw`SELECT id FROM mcp_oauth_clients
          WHERE organization_id=${f.organization.id}::uuid AND team_id=${f.teams[1]!.id}::uuid`, [])
        await assert.rejects(createInstance(f.db, f.actor(), { catalogEntryId: entries[1]!.id,
          scopeType: 'organization', scopeId: f.organization.id }))
        await assert.rejects(createInstance(f.db, f.actor(), { catalogEntryId: entries[0]!.id,
          scopeType: 'user', scopeId: f.people[1]!.id }))
      })
    })
    await t.test('another admin cannot read or manage the original owner’s private connector', async () => {
      const privateEntry = await f.run(0, 1, () => createCatalogEntry(f.db, f.actor(1), {
        ...catalogInput, name: 'Peer private connector',
      }))
      const ownInstance = await f.run(0, 1, () => createInstance(f.db, f.actor(1), {
        catalogEntryId: privateEntry.id, scopeType: 'user', scopeId: f.people[1]!.id,
      }))
      const privateRef = await f.run(0, 1, () => secretStore.put({ accessToken: 'PRIVATE-PEER-CREDENTIAL-SENTINEL' }))
      const ownOverride = await f.run(0, 1, () => f.db.mcpServerCredentialOverride.create({ data: {
        instanceId: ownInstance.id, principalType: 'user', principalId: f.people[1]!.id, credentialRef: privateRef,
      } }))
      await f.run(0, 0, async () => {
        assert.equal(await getAccessibleCatalogEntry(f.db, f.actor(), privateEntry.id), null)
        assert.equal(await canManageEntry(f.db, f.actor(), privateEntry), false)
        assert.equal((await listCatalogEntries(f.db, f.actor(), { view: 'all' }))
          .some((entry) => entry.id === privateEntry.id), false)
        assert.equal((await listInstancesVisibleToUser(f.db, f.organization.id, f.people[0]!.id))
          .some((instance) => instance.id === ownInstance.id), false)
        assert.deepEqual(await f.db.$queryRaw`SELECT id FROM mcp_catalog_entries
          WHERE id=${privateEntry.id}::uuid`, [])
        assert.deepEqual(await f.db.$queryRaw`SELECT id FROM mcp_server_instances
          WHERE id=${ownInstance.id}::uuid`, [])
        assert.deepEqual(await f.db.$queryRaw`SELECT credential_ref FROM mcp_server_credential_overrides
          WHERE id=${ownOverride.id}::uuid`, [])
        assert.deepEqual(await f.db.$queryRaw`SELECT ciphertext FROM mcp_oauth_secret WHERE ref=${privateRef}`, [])
        assert.equal(await resolver.resolve(privateRef), null)
      })
      await f.run(0, 1, async () => {
        assert.equal((await getAccessibleCatalogEntry(f.db, f.actor(1), privateEntry.id))?.id, privateEntry.id)
        assert.equal(await f.db.mcpServerCredentialOverride.count({ where: { id: ownOverride.id } }), 1)
        assert.equal(await resolver.resolve(privateRef), 'PRIVATE-PEER-CREDENTIAL-SENTINEL')
        await assert.rejects(createInstance(f.db, f.actor(1), { catalogEntryId: privateEntry.id,
          scopeType: 'project', scopeId: f.teams[0]!.id }))
      })
    })
    await t.test('the same OAuth issuer registers and reuses only its exact original Team client', async () => {
      let registrations = 0
      const fetchImpl: typeof fetch = async () => {
        registrations += 1
        return Response.json({ client_id: `team-client-${registrations}`,
          client_secret: 'TEAM-CLIENT-SECRET-SENTINEL', registration_access_token: 'REGISTRATION-TOKEN-SENTINEL',
          untrusted_nested: { token: 'UNDECLARED-PROVIDER-SENTINEL' } }, { status: 201 })
      }
      for (const team of [0, 1] as const) {
        await f.run(team, 0, async () => {
          const first = await ensureDynamicClient(f.db, { organizationId: f.organization.id,
            config: config(), redirectUri: 'https://app.nessie.works/api/mcp/oauth/callback',
            secretStore, discovery: { fetchImpl } })
          const second = await ensureDynamicClient(f.db, { organizationId: f.organization.id,
            config: config(), redirectUri: 'https://app.nessie.works/api/mcp/oauth/callback', discovery: { fetchImpl } })
          assert.deepEqual(second, first)
          assert.equal(first.clientId, `team-client-${team + 1}`)
          assert.deepEqual((await f.db.mcpOAuthClient.findMany()).map((row) => row.teamId), [f.teams[team]!.id])
          const client = await f.db.mcpOAuthClient.findFirstOrThrow()
          assert.deepEqual(client.metadata, { client_id: first.clientId })
          assert.ok(client.clientSecretRef)
          assert.equal(await resolver.resolve(client.clientSecretRef), 'TEAM-CLIENT-SECRET-SENTINEL')
        })
      }
      assert.equal(registrations, 2)
      await f.run(0, 1, async () => {
        const client = await f.db.mcpOAuthClient.findFirstOrThrow()
        assert.ok(client.clientSecretRef)
        assert.equal(await resolver.resolve(client.clientSecretRef), 'TEAM-CLIENT-SECRET-SENTINEL')
      })
    })
    await t.test('only sanctioned original-Team API-key placement publishes encrypted material', async () => {
      const apiEntry = await f.run(0, 0, () => createCatalogEntry(f.db, f.actor(), {
        ...catalogInput, name: 'Deliberate shared API key', authMethod: 'api_key',
        authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
      }, { publish: true }))
      const shared = await f.run(0, 0, () => createInstance(f.db, f.actor(), {
        catalogEntryId: apiEntry.id, scopeType: 'organization', scopeId: f.organization.id,
      }))
      const placed = await f.run(0, 0, () => storeInstanceSecret(f.db, secretStore, {
        instance: shared, userId: f.people[0]!.id, access: { role: 'member' },
        authMethod: 'api_key', authConfig: apiEntry.authConfig, secret: 'APPROVED-TEAM-API-KEY-SENTINEL', shared: true,
      }))
      assert.equal(placed.placement, 'shared_default')
      assert.equal(await f.run(0, 1, () => resolver.resolve(placed.credentialRef)), 'APPROVED-TEAM-API-KEY-SENTINEL')
      assert.equal(await f.run(1, 1, () => resolver.resolve(placed.credentialRef)), null)
    })
    await t.test('one-use state keeps exact original human SID, Team and provider expiry', async () => {
      const state = createPgOAuthStateStore(f.db)
      const token = generateState()
      await f.run(0, 1, async () => {
        const original = await captureOAuthOriginal()
        await state.put(token, { ...original, instanceId: instances[0]!.id,
          expiresAt: Date.now() + STATE_TTL_MS - 1000, mode: 'dynamic', codeVerifier: 'v'.repeat(64),
          redirectUri: 'https://app.nessie.works/api/mcp/oauth/callback',
          clientId: 'state-client', tokenEndpoint: config().tokenEndpoint })
        const row = await f.db.mcpOAuthState.findUniqueOrThrow({ where: { token } })
        assert.equal(row.actorId, f.people[1]!.id)
        assert.equal(row.originalSessionId, f.sessionFor(0, 1))
        assert.equal(row.originalScopeGeneration?.toString(), '0')
        assert.equal(row.instanceId, instances[0]!.id)
      })
      await f.run(0, 0, async () => {
        assert.deepEqual(await f.db.$queryRaw`SELECT payload FROM mcp_oauth_states WHERE token=${token}`, [])
        assert.equal(await state.take(token), null)
      })
      assert.equal(await f.run(1, 1, () => state.take(token)), null)
      await f.run(0, 1, async () => {
        assert.equal((await state.take(token))?.teamId, f.teams[0]!.id)
        assert.equal(await state.take(token), null)
      })
    })
    await t.test('provider failure text cannot persist or return a credential sentinel', async () => {
      await f.run(0, 0, async () => {
        const result = await probeConnection({ transport: 'http', url: 'https://93.184.216.34/mcp' },
          () => ({ open: async () => { throw new Error('PROVIDER-SECRET-ERROR-SENTINEL') },
            closeAll: async () => undefined } as unknown as McpClientManager))
        assert.equal(result.error, 'MCP_CONNECTION_PROBE_FAILED')
        await assert.rejects(ensureDynamicClient(f.db, { organizationId: f.organization.id,
          config: config('https://93.184.216.37'), redirectUri: 'https://app.nessie.works/api/mcp/oauth/callback',
          discovery: { fetchImpl: async () => { throw new Error('PROVIDER-SECRET-ERROR-SENTINEL') } } }),
        (error: unknown) => error instanceof Error && !error.message.includes('PROVIDER-SECRET-ERROR-SENTINEL'))
      })
    })
    await t.test('cached owner attribution cannot install a shared connector after live demotion', async () => {
      await f.run(0, 0, async () => {
        await f.fixture.organizationMember.update({ where: { organizationId_userId: {
          organizationId: f.organization.id, userId: f.people[0]!.id,
        } }, data: { role: 'member' } })
        assert.equal(await isAdminUser(f.db, f.organization.id, f.people[0]!.id), false)
        await assert.rejects(createInstance(f.db, f.actor(), { catalogEntryId: entries[0]!.id,
          scopeType: 'team', scopeId: f.teams[0]!.id }))
      })
      await f.fixture.organizationMember.update({ where: { organizationId_userId: {
        organizationId: f.organization.id, userId: f.people[0]!.id,
      } }, data: { role: 'admin' } })
    })
    await t.test('actual owner resolution and MRTR preserve the original selected credential and close', async () => {
      await f.run(0, 0, async () => {
        const entry = await createCatalogEntry(f.db, f.actor(), {
          ...catalogInput, name: 'Original resolved private app', authMethod: 'bearer', authConfig: { method: 'bearer' },
          defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
        })
        const ref = await secretStore.put({ accessToken: 'ORIGINAL-RESOLVED-PRIVATE-SENTINEL' })
        const instance = await f.db.mcpServerInstance.create({ data: { organizationId: f.organization.id,
          teamId: f.teams[0]!.id, catalogEntryId: entry.id, scopeType: 'user', scopeId: f.people[0]!.id,
          installedBy: f.people[0]!.id, credentialRef: ref, lifecycleState: 'active' } })
        const context = { organizationId: f.organization.id, userId: f.people[0]!.id }
        assert.equal(await resolveInstanceMcpTransport(f.db, instance.id, context, { resolve: async () => null }), null)
        const resolved = await resolveInstanceMcpTransport(f.db, instance.id, context, resolver)
        assert.ok(resolved?.originalCredentialUse)
        const calls: Array<{ args: unknown; options: unknown }> = []
        let opened = 0, closed = 0
        const manager = { open: async (spec: { fetchImpl?: unknown }) => {
          assert.equal(typeof spec.fetchImpl, 'function'); opened += 1; return 'fixture-connection'
        }, callTool: async (_id: string, _tool: string, args: unknown, options: unknown) => {
          calls.push({ args, options }); return { isError: false, content: [], resultType: 'complete' }
        }, close: async () => { closed += 1 }, closeAll: async () => undefined } as unknown as McpClientManager
        const continuation = { inputResponses: { approval: { action: 'accept', content: { approved: true } } },
          requestState: 'original-sealed-provider-state' }
        await callInstanceTool({ transport: resolved.transport, originalCredentialUse: resolved.originalCredentialUse,
          toolName: 'crm_record_get', args: { id: 'rec_1' }, continuation, timeoutMs: 20_000,
          managerFactory: () => manager })
        assert.deepEqual(calls, [{ args: { id: 'rec_1' }, options: {
          timeoutMs: 20_000, abort: undefined, continuation,
        } }])
        assert.equal(opened, 1); assert.equal(closed, 1)
        let unsafeOpened = 0
        await assert.rejects(withInstanceMcpConnection({ transport: { transport: 'http', url: 'http://127.0.0.1:9/mcp' },
          managerFactory: () => { unsafeOpened += 1; return manager } }, async () => 'refused'))
        assert.equal(unsafeOpened, 0)
        const plain = await resolveInstanceMcpTransport(f.db, instances[0]!.id, context, resolver)
        assert.ok(plain); assert.equal(plain.originalCredentialUse, null)
        const oauth = await createCatalogEntry(f.db, f.actor(), {
          ...catalogInput, name: 'Pending original OAuth app', authMethod: 'oauth2', authConfig: { method: 'oauth2' },
          defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
        })
        const pending = await f.db.mcpServerInstance.create({ data: { organizationId: f.organization.id,
          teamId: f.teams[0]!.id, catalogEntryId: oauth.id, scopeType: 'user', scopeId: f.people[0]!.id,
          installedBy: f.people[0]!.id, lifecycleState: 'pending_setup' } })
        const signIn = await resolveInstanceMcpTransport(f.db, pending.id, context, resolver)
        assert.equal(signIn?.lifecycleState, 'pending_setup'); assert.equal(signIn?.authMethod, 'oauth2')
      })
    })
    await t.test('a held shared connection rejects original SID retirement and still closes', async () => {
      const sid = await f.makeSession(0, 0)
      const reached = deferred(), release = deferred()
      let closed = 0
      const pending = f.runSession(sid, () => callInstanceTool({
        transport: { transport: 'http', url: 'https://93.184.216.34/mcp' }, toolName: 'crm_record_get', args: {},
        managerFactory: () => ({ open: async () => 'fixture-held-connection', callTool: async () => {
          reached.resolve(); await release.promise
          return { isError: false, content: [{ type: 'text', text: 'RETIRED-PROVIDER-RESULT-SENTINEL' }] }
        }, close: async () => { closed += 1 }, closeAll: async () => undefined } as unknown as McpClientManager),
      }))
      const denied = assert.rejects(pending)
      try {
        await Promise.race([reached.promise, pending])
        await f.fixture.authSession.update({ where: { id: sid }, data: { revokedAt: new Date() } })
        const successor = await f.makeSession(0, 0)
        await f.runSession(successor, () => freshTeamAuthority())
      } finally { release.resolve() }
      await denied
      assert.equal(closed, 1)
    })
    await t.test('provider bytes held over revocation cannot reach the vault or persist under a replacement session', async () => {
      const reached = deferred()
      const released = deferred()
      let vaultWrites = 0
      const secretStore: SecretStore = { put: async () => { vaultWrites += 1; return 'opaque-fixture-ref' } }
      const issuer = config('https://93.184.216.36')
      const fetchImpl: typeof fetch = async () => {
        reached.resolve()
        await released.promise
        return Response.json({ client_id: 'late-client', client_secret: 'HELD-PROVIDER-SECRET-SENTINEL' }, { status: 201 })
      }
      const effect = f.run(0, 0, () => ensureDynamicClient(f.db, { organizationId: f.organization.id,
        config: issuer, redirectUri: 'https://app.nessie.works/api/mcp/oauth/callback', secretStore,
        discovery: { fetchImpl } }))
      const rejection = assert.rejects(effect)
      await Promise.race([reached.promise, effect.then(() => {
        throw new Error('The held boundary was not reached.')
      }, (error: unknown) => { throw error })])
      const originalSid = f.sessionFor(0, 0)
      await f.fixture.authSession.update({ where: { id: originalSid }, data: { revokedAt: new Date() } })
      const replacementSid = await f.makeSession(0, 0)
      assert.notEqual(replacementSid, originalSid)
      await f.runSession(replacementSid, async () => {
        assert.equal((await freshTeamAuthority()).scope.authorityRef, replacementSid)
        assert.ok(await getAccessibleCatalogEntry(f.db, f.actor(), entries[0]!.id))
      })
      released.resolve()
      await rejection
      assert.equal(vaultWrites, 0)
      assert.equal(await f.fixture.mcpOAuthClient.count({ where: { organizationId: f.organization.id,
        teamId: f.teams[0]!.id, issuer: issuer.issuer } }), 0)
    })
    await t.test('retained response JSON rechecks its original peer SID after the byte await', async () => {
      const reached = deferred(), released = deferred()
      const response = Response.json({ access_token: 'HELD-JSON-CREDENTIAL-SENTINEL' })
      Object.defineProperty(response, 'json', { configurable: true, value: async () => {
        reached.resolve()
        await released.promise
        return { access_token: 'HELD-JSON-CREDENTIAL-SENTINEL' }
      } })
      const bytes = f.run(0, 1, async () => {
        const originalFetch = await createOriginalTeamMcpFetch({ fetchImpl: async () => response })
        return (await originalFetch('https://93.184.216.34/token')).json()
      })
      const denied = assert.rejects(bytes)
      await Promise.race([reached.promise, bytes.then(() => {
        throw new Error('The held byte boundary was not reached.')
      }, (error: unknown) => { throw error })])
      const originalSid = f.sessionFor(0, 1)
      await f.fixture.authSession.update({ where: { id: originalSid }, data: { revokedAt: new Date() } })
      const replacementSid = await f.makeSession(0, 1)
      await f.runSession(replacementSid, async () => {
        assert.equal((await freshTeamAuthority()).scope.authorityRef, replacementSid)
        assert.ok(await getAccessibleCatalogEntry(f.db, f.actor(1), entries[0]!.id))
      })
      released.resolve()
      await denied
    })
  })
})
