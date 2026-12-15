import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { McpCatalogEntryRow } from '../src/index.js'
import { AppConnectError, ConnectionFieldsError, storeOwnOAuthClient } from '../src/index.js'
import { runConnectHandshake } from '../src/apps/app-connect.js'
import { catalogEntry, instanceRow, makeAppConnectStub, MEMBER, TEAM } from './app-connect-test-support.js'

/**
 * A person's own sign-in client: entered with the connection's fields, sealed
 * with them, and used only where it was made — for a dynamic server with no
 * client registration (Zoom, ServiceNow's metadata) and for per-instance
 * sign-in addresses a catalogue remote names (ServiceNow's `/oauth_auth.do`).
 * Every DNS answer is a literal IP and every HTTP answer is a stand-in.
 */

const fields = [
  { key: 'instance', kind: 'subdomain', pattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$', example: 'acme', required: true },
  { key: 'serverName', kind: 'server_name', pattern: '^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$', example: 'now-assist-mcp',
    required: true },
] as const
const remote = {
  transport: 'http',
  addressTemplate: 'https://{instance}.service-now.com/sncapps/mcp-server/mcp/{serverName}',
  connectionFields: fields,
}
const acme = { instance: 'acme', serverName: 'now-assist-mcp' }
const acmeUrl = 'https://acme.service-now.com/sncapps/mcp-server/mcp/now-assist-mcp'
const publicDns = async () => ['93.184.216.34']
const refusedWith = (code: string) => (error: unknown) =>
  error instanceof ConnectionFieldsError && error.issues.some((issue) => issue.code === code)

/** A vault for both the own client and the secrets a sign-in mints. */
const vault = () => {
  const items = new Map<string, string>()
  const put = async (bundle: { accessToken: string }) => {
    const ref = `secret_oauth_${items.size + 1}`
    items.set(ref, bundle.accessToken)
    return ref
  }
  return { items, store: { put }, resolver: { resolve: async (ref: string) => items.get(ref) ?? null } }
}

/** Stores a client exactly as the shared writer does, and returns the connection it now carries. */
const withOwnClient = async (client: { clientId: string; clientSecret: string; connectionFields?: unknown }) => {
  const { items, store, resolver } = vault()
  let transportConfig: unknown = { transport: 'http', url: acmeUrl }
  const db = { mcpServerInstance: { update: async ({ data }: { data: { transportConfig: unknown } }) => {
    transportConfig = data.transportConfig
  } } } as unknown as PrismaClient
  await storeOwnOAuthClient(db, store, {
    connection: { id: 'instance-1', scopeType: 'user', scopeId: MEMBER, transportConfig,
      catalogEntry: { defaultTransportConfig: remote } },
    userId: MEMBER, client, urlSafety: { resolveHost: publicDns },
  })
  return { items, store, resolver, transportConfig }
}

test('an own client is sealed with the address its person typed, and only for their own connection', async () => {
  const { items, transportConfig } = await withOwnClient({ clientId: 'sn-client', clientSecret: 'sn-secret',
    connectionFields: { instance: 'ACME', serverName: 'now-assist-mcp' } })
  const ref = (transportConfig as { oauthClientRef: string }).oauthClientRef
  assert.deepEqual(JSON.parse(items.get(ref) ?? '{}'),
    { clientId: 'sn-client', clientSecret: 'sn-secret', connectionFields: acme })
  assert.equal((transportConfig as { url: string }).url, acmeUrl)

  await assert.rejects(withOwnClient({ clientId: 'x', clientSecret: 'y', connectionFields: { ...acme, instance: 'globex' } }),
    refusedWith('different'))
  await assert.rejects(withOwnClient({ clientId: 'x', clientSecret: 'y' }), refusedWith('required'))
  const { store } = vault()
  await assert.rejects(storeOwnOAuthClient({ mcpServerInstance: { update: async () => ({}) } } as never, store, {
    connection: { id: 'team-1', scopeType: 'team', scopeId: TEAM, transportConfig: { transport: 'http', url: acmeUrl },
      catalogEntry: { defaultTransportConfig: remote } },
    userId: MEMBER, client: { clientId: 'x', clientSecret: 'y', connectionFields: acme },
    urlSafety: { resolveHost: publicDns },
  }), (error: unknown) => error instanceof AppConnectError && error.code === 'CONNECT_FORBIDDEN')
})

// ─── A dynamic server that registers no clients ────────────────────────────

const authorizationServer = 'https://auth.service-now.test'
const metadataServer = () => {
  const fetched: string[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    fetched.push(url)
    if ((init?.method ?? 'GET') === 'POST' && url === acmeUrl) {
      return new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } })
    }
    if (url === 'https://acme.service-now.com/.well-known/oauth-protected-resource/sncapps/mcp-server/mcp/now-assist-mcp') {
      return Response.json({ authorization_servers: [authorizationServer] })
    }
    if (url === `${authorizationServer}/.well-known/oauth-authorization-server`) {
      // No registration_endpoint: this server registers no clients by itself.
      return Response.json({ authorization_endpoint: `${authorizationServer}/authorize`,
        token_endpoint: `${authorizationServer}/token`, code_challenge_methods_supported: ['S256'] })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetched, fetchImpl }
}

const signIn = async (entry: McpCatalogEntryRow, transportConfig: unknown, secrets = vault(),
  connectionFields: unknown = acme) => {
  const { fetchImpl } = metadataServer()
  const connection = instanceRow({ transportConfig })
  const stub = makeAppConnectStub({ entry, instance: connection, role: 'owner',
    oauthDiscovery: { fetchImpl, resolveHost: publicDns } })
  stub.ctx.oauth.resolveHost = publicDns
  stub.ctx.oauth.secretStore = secrets.store
  stub.ctx.secretResolver = secrets.resolver
  stub.ctx.oauth.connectionFields = connectionFields
  const outcome = await runConnectHandshake(stub.ctx, { id: entry.id, label: 'ServiceNow', authMethod: 'oauth2',
    defaultTransportConfig: entry.defaultTransportConfig }, connection, { reauthorize: true })
  const state = outcome.status === 'authorize'
    ? await stub.ctx.oauth.stateStore!.peek(new URL(outcome.authorizationUrl).searchParams.get('state') ?? '')
    : null
  return { outcome, state }
}

const dynamicEntry = catalogEntry({ defaultTransportConfig: remote, authMethod: 'oauth2',
  authConfig: { method: 'oauth2' } } as Partial<McpCatalogEntryRow>)

test('a server with no client registration asks for the person\'s own client', async () => {
  const { outcome } = await signIn(dynamicEntry, { transport: 'http', url: acmeUrl })
  assert.equal(outcome.status, 'needs_client')
})

test('the own client signs in at the address it was made for, and nowhere else', async () => {
  const own = await withOwnClient({ clientId: 'sn-client', clientSecret: 'sn-secret', connectionFields: acme })
  const secrets = { ...vault(), resolver: own.resolver, store: own.store }
  const { outcome, state } = await signIn(dynamicEntry, own.transportConfig, secrets)
  assert.equal(outcome.status, 'authorize')
  const authorize = new URL(outcome.status === 'authorize' ? outcome.authorizationUrl : '')
  assert.equal(`${authorize.origin}${authorize.pathname}`, `${authorizationServer}/authorize`)
  assert.equal(authorize.searchParams.get('client_id'), 'sn-client')
  assert.equal(state?.clientId, 'sn-client')
  assert.equal(state?.transportUrl, acmeUrl)
  assert.deepEqual(state?.connectionFields, acme)

  // The same client sealed for another instance is never sent to this one.
  const elsewhere = await withOwnClient({ clientId: 'sn-client', clientSecret: 'sn-secret', connectionFields: acme })
  const ref = (elsewhere.transportConfig as { oauthClientRef: string }).oauthClientRef
  elsewhere.items.set(ref, JSON.stringify({ clientId: 'globex-client', clientSecret: 's',
    connectionFields: { ...acme, instance: 'globex' } }))
  const reused = await signIn(dynamicEntry, elsewhere.transportConfig,
    { ...vault(), resolver: elsewhere.resolver, store: elsewhere.store })
  assert.equal(reused.outcome.status, 'needs_client')
})

// ─── Sign-in addresses on the customer's own instance ──────────────────────

const staticEntry = catalogEntry({ defaultTransportConfig: remote, authMethod: 'oauth2', authConfig: {
  method: 'oauth2', authorizationUrl: 'https://{instance}.service-now.com/oauth_auth.do',
  tokenUrl: 'https://{instance}.service-now.com/oauth_token.do', scopes: [], clientSource: 'operator_or_instance',
} } as Partial<McpCatalogEntryRow>)

test('ServiceNow signs in on the filled instance with the person\'s own client', async () => {
  assert.equal((await signIn(staticEntry, { transport: 'http', url: acmeUrl })).outcome.status, 'needs_client')

  const own = await withOwnClient({ clientId: 'sn-client', clientSecret: 'sn-secret', connectionFields: acme })
  const { outcome, state } = await signIn(staticEntry, own.transportConfig,
    { ...vault(), resolver: own.resolver, store: own.store })
  assert.equal(outcome.status, 'authorize')
  const authorize = new URL(outcome.status === 'authorize' ? outcome.authorizationUrl : '')
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://acme.service-now.com/oauth_auth.do')
  assert.equal(authorize.searchParams.get('client_id'), 'sn-client')
  assert.equal(state?.tokenEndpoint, 'https://acme.service-now.com/oauth_token.do')
  assert.equal(state?.transportUrl, acmeUrl)
  assert.deepEqual(state?.connectionFields, acme)

  // Another instance's values are refused before any address is built.
  const ownSecrets = { ...vault(), resolver: own.resolver, store: own.store }
  await assert.rejects(signIn(staticEntry, own.transportConfig, ownSecrets,
    { ...acme, instance: 'globex' }), refusedWith('different'))
})
