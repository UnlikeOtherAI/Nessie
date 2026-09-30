import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createAuthControlAdmitter, createScopedPgPool, createTeamScopeAdmitter, disconnectControlPools,
  disconnectPrismaClient, getAuthControl, getPrismaClient, withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; MCP PostgreSQL proof cannot skip.`)
  return value
}

test('MCP credentials and OAuth keep the original human and exact Team in restricted PostgreSQL', async (t) => {
  const runtime = new URL(required('DATABASE_URL')), migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `MCP proof ${randomUUID()}` } })
  const humans = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@mcp-isolation.invalid`, displayName: 'Local fixture',
  } })))
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  const identity = (proof: number) => ({ human: humans[proof === 1 ? 1 : 0]!, team: teams[proof === 2 ? 1 : 0]! })
  const sessions = await Promise.all([0, 1, 2, 3].map((proof) => {
    const { human, team } = identity(proof)
    return fixture.authSession.create({ data: { id: randomUUID(), userId: human.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
  }))
  for (const proof of [0, 1, 2, 3]) {
    const { human, team } = identity(proof)
    await fixture.$executeRawUnsafe(`INSERT INTO security.session_authority_bindings
      (session_id,scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,evidence_digest,expires_at)
      VALUES($1::uuid,0,$2::uuid,0,$3::uuid,$4::uuid,'local-fixture',$5,now()+interval '1 hour')`,
    sessions[proof]!.id, human.id, org.id, team.id, 'a'.repeat(64))
  }
  for (const human of humans) await fixture.organizationMember.create({ data: {
    organizationId: org.id, userId: human.id, role: 'admin',
  } })
  for (const [human, team] of [[humans[0]!, teams[0]!], [humans[1]!, teams[0]!], [humans[0]!, teams[1]!]]) {
    await fixture.teamMember.create({ data: { userId: human!.id, teamId: team!.id, role: 'member' } })
  }
  const admission = (proof: number): TeamScopeAdmission => ({ organizationId: org.id, teamId: identity(proof).team.id,
    principalId: identity(proof).human.id, principalKind: 'user', subjectVersion: '0', authorityKind: 'human_session',
    authorityRef: sessions[proof]!.id, authorityFence: '0', externalOrganizationId: null, externalTeamId: null,
    expiresAt: Date.now() + 30_000 })
  const admitter = createTeamScopeAdmitter({ verify: async (proof) => {
    assert.ok(proof === 0 || proof === 1 || proof === 2 || proof === 3)
    return admission(proof)
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const control = (proof: number) => createAuthControlAdmitter({ verify: async () => ({ ...admission(proof),
    kind: 'interactive_session', issuerId: 'nessie.session.v1', evidenceDigest: 'a'.repeat(64),
  }) }).admit('fixed original fixture verifier')
  const db = getPrismaClient({ connectionLimit: 1 }), native = createScopedPgPool(runtime.toString(), { max: 1 })
  const productSlug = `fixture-${randomUUID()}`
  await fixture.integratedProduct.create({ data: { slug: productSlug, name: 'Owned fixture descriptor',
    summary: 'Own deterministic metadata', category: 'development', authMode: 'oauth_mcp', defaultInstallState: 'installable' } })
  const homes: {
    catalog: string; instance: string; shared: string; override: string;
    secret: string; token: string; registry: string; integration: string;
  }[] = []
  const catalogData = (proof: number, visibility: 'private' | 'public' = 'private') => ({ organizationId: org.id,
    name: `Fixture ${randomUUID()}`, label: 'Own fixture', description: 'Own connector', protocol: 'http' as const,
    authMethod: 'api_key' as const, authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
    defaultTransportConfig: { transport: 'http', url: 'https://example.invalid/mcp' }, ownerUserId: identity(proof).human.id,
    createdBy: identity(proof).human.id, visibility, status: visibility === 'public' ? 'published' as const : 'draft' as const })
  const mint = () => db.mcpOAuthSecret.create({ data: {
    ref: `secret_mcp_${randomUUID()}`, ciphertext: 'owned cipher', iv: 'owned iv', authTag: 'owned tag',
  } })
  try {
    await t.test('original owners create private catalogues, instances, credentials and state', async () => {
      for (const proof of [0, 1, 2]) await scoped(proof, async () => {
        const { human, team } = identity(proof)
        const catalog = await db.mcpCatalogEntry.create({ data: catalogData(proof) })
        const publicCatalog = await db.mcpCatalogEntry.create({ data: catalogData(proof, 'public') })
        const secret = await mint()
        const instance = await db.mcpServerInstance.create({ data: { catalogEntryId: catalog.id,
          organizationId: org.id, scopeType: 'user', scopeId: human.id, credentialRef: secret.ref,
          installedBy: human.id } })
        const shared = await db.mcpServerInstance.create({ data: { catalogEntryId: publicCatalog.id,
          organizationId: org.id, scopeType: 'team', scopeId: team.id, installedBy: human.id } })
        const override = await db.mcpServerCredentialOverride.create({ data: { instanceId: shared.id,
          principalType: 'user', principalId: human.id, credentialRef: secret.ref } })
        const token = `fixture-${randomUUID()}`
        const state = await db.mcpOAuthState.create({ data: { token, expiresAt: new Date(Date.now() + 60_000),
          payload: { instanceId: instance.id, organizationId: org.id, teamId: team.id, actorId: human.id,
            originalAuthority: { kind: 'human_session', ref: sessions[proof]!.id, fence: '0', subjectVersion: '0' },
            mode: 'static', redirectUri: 'https://example.invalid/callback', codeVerifier: 'owned proof' } } })
        const registry = await db.toolRegistryEntry.create({ data: { organizationId: org.id,
          scopeKey: `mcp:${instance.id}`, toolId: `fixture.${randomUUID()}`, label: 'Own tool',
          description: 'Own private tool', overview: 'Own private tool', mcpInstanceId: instance.id } })
        const integration = await db.productIntegrationRun.create({ data: { organizationId: org.id, teamId: team.id,
          productSlug, connectorId: instance.id, requestedByUserId: human.id } })
        assert.equal(state.actorId, human.id)
        assert.equal(state.originalSessionId, sessions[proof]!.id)
        assert.equal(state.instanceId, instance.id)
        assert.equal(secret.ownerUserId, human.id)
        assert.equal(secret.credentialAudience, 'private')
        homes.push({ catalog: catalog.id, instance: instance.id, shared: shared.id, override: override.id,
          secret: secret.ref, token, registry: registry.id, integration: integration.id })
      })
    })
    await t.test('same-Team peer admin and sibling Team cannot read or mutate private MCP graph', async () => {
      for (const proof of [1, 2]) await scoped(proof, async () => {
        const home = homes[0]!
        for (const [table, column, value] of [['mcp_catalog_entries', 'id', home.catalog],
          ['mcp_server_instances', 'id', home.instance], ['mcp_server_credential_overrides', 'id', home.override],
          ['mcp_oauth_states', 'token', home.token], ['mcp_oauth_secret', 'ref', home.secret],
          ['tool_registry_entries', 'id', home.registry], ['product_integration_runs', 'id', home.integration]]) {
          assert.equal((await native.query(`SELECT ${column} FROM ${table} WHERE ${column}::text=$1`, [value])).rowCount, 0)
          assert.equal((await native.query(`DELETE FROM ${table} WHERE ${column}::text=$1`, [value])).rowCount, 0)
        }
        await assert.rejects(db.mcpServerInstance.create({ data: { catalogEntryId: home.catalog,
          organizationId: org.id, scopeType: 'user', scopeId: identity(proof).human.id,
          installedBy: identity(proof).human.id } }))
        await assert.rejects(db.mcpServerCredentialOverride.create({ data: { instanceId: home.shared,
          principalType: 'user', principalId: identity(proof).human.id, credentialRef: home.secret } }))
      })
      await scoped(1, async () => assert.ok(await db.mcpServerInstance.findUnique({ where: { id: homes[0]!.shared } })))
    })
    await t.test('replacement original-person browser cannot take OAuth state or change receipt pins', async () => {
      await scoped(3, async () => {
        assert.equal(await db.mcpOAuthState.findUnique({ where: { token: homes[0]!.token } }), null)
        assert.equal((await native.query('DELETE FROM mcp_oauth_states WHERE token=$1', [homes[0]!.token])).rowCount, 0)
      })
      await scoped(0, async () => {
        await assert.rejects(db.mcpOAuthState.update({ where: { token: homes[0]!.token }, data: {
          originalSessionId: sessions[3]!.id } }))
        await assert.rejects(db.mcpServerInstance.update({ where: { id: homes[0]!.instance }, data: {
          scopeType: 'team', scopeId: teams[0]!.id } }))
        assert.equal((await db.mcpOAuthState.delete({ where: { token: homes[0]!.token } })).actorId, humans[0]!.id)
        assert.equal(await db.mcpOAuthState.findUnique({ where: { token: homes[0]!.token } }), null)
      })
    })
    await t.test('orphan secrets stay private and known references cannot self-publish', async () => {
      let ref = ''
      await scoped(0, async () => {
        ref = (await mint()).ref
        await assert.rejects(db.mcpOAuthSecret.update({ where: { ref }, data: {
          credentialAudience: 'mcp_api_key', credentialPlacementId: homes[0]!.shared } }))
        await assert.rejects(native.query('SELECT security.auth_publish_mcp_api_key_secret($1::jsonb)',
          [JSON.stringify({ secretRef: ref, instanceId: homes[0]!.shared })]), { code: '42501' })
      })
      await scoped(1, async () => assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref } }), null))
    })
    await t.test('fixed shared API-key publication uses current admin role and exact placement', async () => {
      let ref = ''
      await scoped(0, async () => {
        ref = (await mint()).ref
        await db.mcpServerInstance.update({ where: { id: homes[0]!.shared }, data: { credentialRef: ref } })
      })
      await assert.rejects(getAuthControl().publishMcpApiKeySecret(await control(1), {
        secretRef: ref, instanceId: homes[0]!.shared,
      }))
      await assert.rejects(getAuthControl().publishMcpApiKeySecret(await control(0), {
        secretRef: ref, instanceId: homes[2]!.shared,
      }))
      await fixture.organizationMember.update({ where: { organizationId_userId: {
        organizationId: org.id, userId: humans[0]!.id,
      } }, data: { role: 'member' } })
      await assert.rejects(getAuthControl().publishMcpApiKeySecret(await control(0), {
        secretRef: ref, instanceId: homes[0]!.shared,
      }))
      for (const role of ['owner', 'admin'] as const) {
        await fixture.organizationMember.update({ where: { organizationId_userId: {
          organizationId: org.id, userId: humans[0]!.id,
        } }, data: { role } })
        assert.deepEqual(await getAuthControl().publishMcpApiKeySecret(await control(0), {
          secretRef: ref, instanceId: homes[0]!.shared,
        }), { published: true })
      }
      await scoped(1, async () => {
        assert.equal((await db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })).credentialAudience, 'mcp_api_key')
        await assert.rejects(db.mcpServerCredentialOverride.update({ where: { id: homes[1]!.override },
          data: { credentialRef: ref } }))
      })
      await scoped(2, async () => assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref } }), null))
      await scoped(0, async () => {
        await db.mcpServerInstance.update({ where: { id: homes[0]!.shared }, data: { credentialRef: null } })
      })
      await scoped(1, async () => assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref } }), null))
    })
    await t.test('Team DCR clients and HubSpot sharing require their own fixed source placement', async () => {
      let clientRef = '', hubspotRef = ''
      let clientId = '', connectionId = ''
      await scoped(0, async () => {
        clientRef = (await mint()).ref
        hubspotRef = (await mint()).ref
        const client = await db.mcpOAuthClient.create({ data: { organizationId: org.id,
          issuer: `https://issuer-${randomUUID()}.invalid`, clientId: 'remote public app',
          clientSecretRef: clientRef, redirectUris: ['https://example.invalid/callback'] } })
        clientId = client.id
        const connection = await db.hubspotSyncConnection.create({ data: { organizationId: org.id, teamId: teams[0]!.id,
          portalId: 'exact remote account', connectionRef: hubspotRef, config: {} } })
        connectionId = connection.id
      })
      await scoped(1, async () => {
        assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref: clientRef } }), null)
        assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref: hubspotRef } }), null)
      })
      await fixture.organizationMember.update({ where: { organizationId_userId: {
        organizationId: org.id, userId: humans[0]!.id,
      } }, data: { role: 'member' } })
      assert.deepEqual(await getAuthControl().publishMcpTeamClientSecret(await control(0), {
        secretRef: clientRef, clientId,
      }), { published: true })
      await assert.rejects(getAuthControl().publishHubspotSecret(await control(0), {
        secretRef: hubspotRef, connectionId,
      }))
      await fixture.organizationMember.update({ where: { organizationId_userId: {
        organizationId: org.id, userId: humans[0]!.id,
      } }, data: { role: 'admin' } })
      assert.deepEqual(await getAuthControl().publishHubspotSecret(await control(0), {
        secretRef: hubspotRef, connectionId,
      }), { published: true })
      await scoped(1, async () => {
        assert.equal((await db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: clientRef } })).credentialAudience,
          'mcp_team_client')
        assert.equal((await db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref: hubspotRef } })).credentialAudience,
          'hubspot')
      })
      await scoped(2, async () => {
        assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref: clientRef } }), null)
        assert.equal(await db.mcpOAuthSecret.findUnique({ where: { ref: hubspotRef } }), null)
      })
    })
    await t.test('registration metadata has closed source fields and no caller safety attestation', async () => {
      const data = { organizationId: org.id, issuer: `https://issuer-${randomUUID()}.invalid`,
        clientId: 'registered app', redirectUris: ['https://example.invalid/callback'] }
      await scoped(0, async () => {
        for (const metadata of [{ client_secret: 'refused credential' }, { registration_access_token: 'refused' },
          { extra_provider_field: 'refused' }, { client_id: 'another app' }, { redirect_uris: [42] },
          { client_id_issued_at: -1 }]) {
          await assert.rejects(db.mcpOAuthClient.create({ data: {
            ...data, metadata, registrationMetadataSafe: true,
          } }))
        }
        const client = await db.mcpOAuthClient.create({ data: { ...data, registrationMetadataSafe: false,
          metadata: { client_id: data.clientId, client_id_issued_at: 123, client_secret_expires_at: 0,
            redirect_uris: data.redirectUris, client_name: 'Registered app', grant_types: ['authorization_code'],
            response_types: ['code'], token_endpoint_auth_method: 'none', scope: 'profile' } } })
        assert.equal(client.registrationMetadataSafe, true)
      })
      const historical = await fixture.mcpOAuthClient.create({ data: { ...data,
        issuer: `https://issuer-${randomUUID()}.invalid`, teamId: teams[0]!.id,
        isolationState: 'active', dataKind: 'TEAM_CLIENT', metadata: { legacy: 'unproved' } } })
      await scoped(0, async () => {
        assert.equal(await db.mcpOAuthClient.findUnique({ where: { id: historical.id } }), null)
      })
    })
    await t.test('canonical Personal Assistant key and owner binding remain reachable', async () => {
      await scoped(0, async () => {
        const root = await db.project.create({ data: { organizationId: org.id, name: 'Own home', channelRoot: true } })
        const agent = await db.agent.create({ data: { organizationId: org.id, ownerUserId: humans[0]!.id,
          name: 'Own PA', agentKind: 'personal_assistant', visibility: 'private', systemManaged: true,
          surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
        const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[0]!.id,
          projectId: root.id, label: 'Own PA', slug: randomUUID(), type: 'dm', visibility: 'private',
          systemChannelType: 'personal_assistant', dmKey: `pa:${org.id}:${humans[0]!.id}` } })
        await db.channelMember.create({ data: { channelId: channel.id, userId: humans[0]!.id } })
        await assert.rejects(db.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } }))
        await db.agentBinding.create({ data: {
          agentId: agent.id, channelId: channel.id, principalUserId: humans[0]!.id,
        } })
        assert.ok(await db.channel.findUnique({ where: { id: channel.id } }))
      })
    })
  } finally {
    await native.end()
    await disconnectPrismaClient()
    await disconnectControlPools()
    await fixture.$disconnect()
  }
})
