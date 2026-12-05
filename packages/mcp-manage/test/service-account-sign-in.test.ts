import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { McpCatalogEntryRow } from '../src/index.js'
import { AppConnectError, connectWithClientCredentials, ConnectionFieldsError, storeOwnOAuthClient } from '../src/index.js'
import { runConnectHandshake } from '../src/apps/app-connect.js'
import { catalogEntry, instanceRow, makeAppConnectStub, MEMBER, TEAM } from './app-connect-test-support.js'

/**
 * Two sign-ins that need no vendor metadata: a service account through the
 * client-credentials grant (MongoDB Atlas's MCP configurations), and an Entra
 * sign-in whose scope is the person's own Dataverse environment. Every DNS
 * answer is a literal IP and every token endpoint a stand-in.
 */

const publicDns = async () => ['93.184.216.34']
const atlasUrl = 'https://mcp.mongodb.com/mcp'
const tokenUrl = 'https://cloud.mongodb.com/api/oauth/token'
const atlas = catalogEntry({ authMethod: 'oauth2', defaultTransportConfig: { transport: 'http', url: atlasUrl },
  authConfig: { method: 'oauth2', grant: 'client_credentials', tokenUrl, scopes: [], clientSource: 'operator_or_instance' },
} as Partial<McpCatalogEntryRow>)

const vault = () => {
  const items = new Map<string, string>()
  const bundles = new Map<string, Record<string, unknown>>()
  const put = async (bundle: { accessToken: string } & Record<string, unknown>) => {
    const ref = `secret_oauth_${items.size + 1}`
    items.set(ref, bundle.accessToken)
    bundles.set(ref, bundle)
    return ref
  }
  return { items, bundles, store: { put }, resolver: { resolve: async (ref: string) => items.get(ref) ?? null } }
}

const withServiceAccount = async (secrets = vault()) => {
  let transportConfig: unknown = {}
  await storeOwnOAuthClient({ mcpServerInstance: { update: async ({ data }: { data: { transportConfig: unknown } }) => {
    transportConfig = data.transportConfig
  } } } as unknown as PrismaClient, secrets.store, {
    connection: { id: 'instance-1', scopeType: 'user', scopeId: MEMBER, transportConfig,
      catalogEntry: { defaultTransportConfig: { transport: 'http', url: atlasUrl } } },
    userId: MEMBER, client: { clientId: 'mdb_sa_id_1', clientSecret: 'mdb_sa_sk_1' },
  })
  return transportConfig
}

const tokenServer = (status = 200) => {
  const calls: Array<{ url: string; body: string; authorization: string | null }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: String(init?.body), authorization: new Headers(init?.headers).get('authorization') })
    return status === 200 ? Response.json({ access_token: 'sa-token', expires_in: 3600, token_type: 'Bearer' })
      : Response.json({ error: 'invalid_client' }, { status })
  }) as typeof fetch
  return { calls, fetchImpl }
}

const connect = async (transportConfig: unknown, secrets: ReturnType<typeof vault>, fetchImpl: typeof fetch) => {
  const connection = instanceRow({ transportConfig })
  const stub = makeAppConnectStub({ entry: atlas, instance: connection, role: 'owner',
    oauthDiscovery: { fetchImpl, resolveHost: publicDns } })
  stub.ctx.oauth.resolveHost = publicDns
  stub.ctx.oauth.secretStore = secrets.store
  stub.ctx.secretResolver = secrets.resolver
  const outcome = await runConnectHandshake(stub.ctx, { id: atlas.id, label: 'MongoDB Atlas', authMethod: 'oauth2',
    defaultTransportConfig: atlas.defaultTransportConfig }, connection, { reauthorize: true })
  return { outcome, stub }
}

test('a service-account app asks for the account, then signs in server-side and is probed', async () => {
  const empty = await connect({}, vault(), tokenServer().fetchImpl)
  assert.deepEqual(empty.outcome, { status: 'needs_client', connectionId: 'instance-1', serviceAccount: true })

  const secrets = vault()
  const transportConfig = await withServiceAccount(secrets)
  const { calls, fetchImpl } = tokenServer()
  const { outcome, stub } = await connect(transportConfig, secrets, fetchImpl)
  assert.equal(outcome.status, 'connected')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, tokenUrl)
  assert.equal(new URLSearchParams(calls[0]?.body).get('grant_type'), 'client_credentials')
  assert.equal(calls[0]?.authorization, `Basic ${Buffer.from('mdb_sa_id_1:mdb_sa_sk_1').toString('base64')}`)
  // The token is stored to renew itself with the same client, and placed on the person's own connection.
  const placed = stub.updates.find((update) => typeof update.credentialRef === 'string')?.credentialRef as string
  assert.deepEqual({ ...secrets.bundles.get(placed) }, { accessToken: 'sa-token', expiresIn: 3600, tokenType: 'Bearer',
    tokenEndpoint: tokenUrl, clientId: 'mdb_sa_id_1', clientSecret: 'mdb_sa_sk_1', grant: 'client_credentials' })
})

test('a refused service account is said as that, and a shared connection never takes one', async () => {
  const secrets = vault()
  const transportConfig = await withServiceAccount(secrets)
  await assert.rejects(connect(transportConfig, secrets, tokenServer(401).fetchImpl),
    (error: unknown) => error instanceof Error && 'code' in error && error.code === 'oauth_invalid_client')
  await assert.rejects(connectWithClientCredentials({
    prisma: { mcpServerInstance: { update: async () => ({}) } } as never,
    connection: { id: 'team-1', scopeType: 'team', scopeId: TEAM, transportConfig },
    catalogEntry: atlas, userId: MEMBER, secretStore: secrets.store, secretResolver: secrets.resolver,
    fetchImpl: tokenServer().fetchImpl, urlSafety: { resolveHost: publicDns },
  }), (error: unknown) => error instanceof AppConnectError && error.code === 'CONNECT_FORBIDDEN')
})

// ─── Dataverse: the Entra scope is the person's own environment ────────────

const fields = [{ key: 'environmentHost', kind: 'host', pattern: '^[a-z0-9-]+\\.crm[0-9]*\\.dynamics\\.com$',
  example: 'contoso.crm4.dynamics.com', required: true }] as const
const dataverseRemote = { transport: 'http', addressTemplate: 'https://{environmentHost}/api/mcp', connectionFields: fields }
const dataverse = catalogEntry({ authMethod: 'oauth2', defaultTransportConfig: dataverseRemote, authConfig: {
  method: 'oauth2', authorizationUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/organizations/oauth2/v2.0/token',
  scopes: ['https://{environmentHost}/.default', 'offline_access'], resourceIndicator: false,
  clientSource: 'operator_or_instance',
} } as Partial<McpCatalogEntryRow>)
const contosoUrl = 'https://contoso.crm4.dynamics.com/api/mcp'

test('Dataverse asks Entra for the person\'s own environment, with no resource parameter', async () => {
  const secrets = vault()
  let transportConfig: unknown = { transport: 'http', url: contosoUrl }
  await storeOwnOAuthClient({ mcpServerInstance: { update: async ({ data }: { data: { transportConfig: unknown } }) => {
    transportConfig = data.transportConfig
  } } } as unknown as PrismaClient, secrets.store, {
    connection: { id: 'instance-1', scopeType: 'user', scopeId: MEMBER, transportConfig,
      catalogEntry: { defaultTransportConfig: dataverseRemote } },
    userId: MEMBER, client: { clientId: 'entra-app', clientSecret: 'entra-secret',
      connectionFields: { environmentHost: 'contoso.crm4.dynamics.com' } },
    urlSafety: { resolveHost: publicDns },
  })
  const connection = instanceRow({ transportConfig })
  const stub = makeAppConnectStub({ entry: dataverse, instance: connection, role: 'owner' })
  stub.ctx.oauth.resolveHost = publicDns
  stub.ctx.oauth.secretStore = secrets.store
  stub.ctx.secretResolver = secrets.resolver
  stub.ctx.oauth.connectionFields = { environmentHost: 'contoso.crm4.dynamics.com' }
  const outcome = await runConnectHandshake(stub.ctx, { id: dataverse.id, label: 'Dataverse', authMethod: 'oauth2',
    defaultTransportConfig: dataverseRemote }, connection, { reauthorize: true })
  assert.equal(outcome.status, 'authorize')
  const authorize = new URL(outcome.status === 'authorize' ? outcome.authorizationUrl : '')
  assert.equal(authorize.searchParams.get('scope'), 'https://contoso.crm4.dynamics.com/.default offline_access')
  assert.equal(authorize.searchParams.get('client_id'), 'entra-app')
  assert.equal(authorize.searchParams.get('resource'), null)

  // A value that would move the scope's host never reaches Entra.
  stub.ctx.oauth.connectionFields = { environmentHost: 'contoso.crm4.dynamics.com.evil.example' }
  await assert.rejects(runConnectHandshake(stub.ctx, { id: dataverse.id, label: 'Dataverse', authMethod: 'oauth2',
    defaultTransportConfig: dataverseRemote }, connection, { reauthorize: true }),
  (error: unknown) => error instanceof ConnectionFieldsError)
})

test('Shopify Admin exchanges credentials only for the store bound to the client and seals the token with it', async () => {
  const transport = { transport: 'first_party', provider: 'shopify-admin' }
  const entry = { defaultTransportConfig: transport, authConfig: { method: 'oauth2', grant: 'client_credentials',
    tokenUrl: 'https://{store}.myshopify.com/admin/oauth/access_token', scopes: [], clientSource: 'operator_or_instance' } }
  const secrets = vault()
  const connection = { id: 'shop', scopeType: 'user', scopeId: MEMBER, transportConfig: {} }
  const db = { mcpServerInstance: { update: async ({ data }: { data: { transportConfig?: unknown } }) => {
    Object.assign(connection, data)
  } } } as unknown as PrismaClient
  const server = tokenServer()
  const input = { prisma: db, connection, catalogEntry: entry, userId: MEMBER, secretStore: secrets.store,
    secretResolver: secrets.resolver, fetchImpl: server.fetchImpl, urlSafety: { resolveHost: publicDns } }
  await assert.rejects(connectWithClientCredentials(input), { code: 'oauth_needs_service_account' })
  await storeOwnOAuthClient(db, secrets.store, { connection: { ...connection, catalogEntry: entry },
    userId: MEMBER, client: { clientId: 'test-id', clientSecret: 'test-secret', connectionFields: { store: 'demo' } },
    urlSafety: input.urlSafety })
  await assert.rejects(connectWithClientCredentials({ ...input, connectionFields: { store: 'other' } }),
    { code: 'oauth_needs_service_account' })
  await assert.rejects(connectWithClientCredentials({ ...input, catalogEntry: { ...entry, authConfig: {
    ...entry.authConfig, tokenUrl: 'https://other.myshopify.com/admin/oauth/access_token' } } }),
    { code: 'MCP_OAUTH_URL_UNSAFE' })
  assert.equal(server.calls.length, 0)
  assert.equal(await connectWithClientCredentials(input), true)
  assert.equal(server.calls.length, 1)
  const sent = server.calls[0]!
  assert.equal(sent.url, 'https://demo.myshopify.com/admin/oauth/access_token')
  assert.equal(sent.authorization, null)
  assert.deepEqual(Object.fromEntries(new URLSearchParams(sent.body)), {
    grant_type: 'client_credentials', client_id: 'test-id', client_secret: 'test-secret',
  })
  const bundle = [...secrets.bundles.values()].at(-1)
  assert.deepEqual(bundle?.connectionFields, { store: 'demo' })
  assert.equal(bundle?.grant, 'client_credentials')
  assert.equal(bundle?.tokenEndpoint, sent.url)
})
