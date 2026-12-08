import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { McpCatalogEntryRow } from '../src/index.js'
import {
  buildAuthorizedTransport,
  ConnectionFieldsError,
  createInstance,
  credentialForRemoteAddress,
  McpInstanceError,
  storeInstanceSecret,
} from '../src/index.js'
import { resolveConnection, runConnectHandshake } from '../src/apps/app-connect.js'
import { actor, catalogEntry, instanceRow, makeAppConnectStub, MEMBER, OTHER, TEAM } from './app-connect-test-support.js'

/**
 * A remote MCP server at the customer's own address: its connection is made at
 * the address its fields fill and at no other, and every credential is sealed
 * with the values it was entered with, so one person's address never meets
 * another person's credential. Every DNS answer here is a literal public or
 * private IP, so nothing leaves the process.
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
const otherUrl = 'https://globex.service-now.com/sncapps/mcp-server/mcp/now-assist-mcp'
const publicDns = async () => ['93.184.216.34']
const templated = (authMethod: 'none' | 'oauth2' | 'api_key' = 'none'): McpCatalogEntryRow => catalogEntry({
  defaultTransportConfig: remote,
  authMethod,
  authConfig: authMethod === 'api_key'
    ? { method: 'api_key', headerName: 'x-sn-key', valuePrefix: '' } : { method: authMethod },
} as Partial<McpCatalogEntryRow>)
const refusedWith = (code: string) => (error: unknown) =>
  error instanceof ConnectionFieldsError && error.issues.some((issue) => issue.code === code)

const connecting = (connectionFields: unknown, resolveHost = publicDns) => {
  const stub = makeAppConnectStub({ entry: templated(), instance: null })
  stub.ctx.oauth.resolveHost = resolveHost
  stub.ctx.oauth.connectionFields = connectionFields
  return { stub, connect: () => resolveConnection(stub.ctx, 'entry-1', 'user', MEMBER, templated()) }
}

test('connect creates the connection at the address its fields fill', async () => {
  const { stub, connect } = connecting({ instance: ' ACME ', serverName: 'now-assist-mcp' })
  await connect()
  assert.deepEqual(stub.created[0]?.transportConfig, { transport: 'http', url: acmeUrl })
})

test('a value that would change the host or the path shape is refused before anything is created', async () => {
  for (const instance of ['acme.evil.example', 'evil.example/x', 'acme@evil.example', 'acme:443', 'ac me', '-acme',
    'https://acme', '127.0.0.1']) {
    const { stub, connect } = connecting({ ...acme, instance })
    await assert.rejects(connect(), refusedWith('invalid'), instance)
    assert.equal(stub.created.length, 0, instance)
  }
  for (const serverName of ['a/b', '..', '.hidden', '%2e%2e', 'x?y=1', 'x#y', 'x y', 'x\\y', '']) {
    const { stub, connect } = connecting({ ...acme, serverName })
    await assert.rejects(connect(), refusedWith(serverName ? 'invalid' : 'required'), serverName)
    assert.equal(stub.created.length, 0, serverName)
  }
  const { stub, connect } = connecting({ ...acme, region: 'eu' })
  await assert.rejects(connect(), refusedWith('unknown'))
  assert.equal(stub.created.length, 0)
})

test('an address that resolves to a private network is refused', async () => {
  for (const address of ['10.0.0.7', '127.0.0.1', '169.254.169.254', '::1']) {
    const { stub, connect } = connecting(acme, async () => [address])
    await assert.rejects(connect(), refusedWith('unreachable'), address)
    assert.equal(stub.created.length, 0, address)
  }
})

test('no other doorway can give a templated connection an address of its own', async () => {
  const { ctx } = makeAppConnectStub({ entry: templated(), instance: null })
  const install = (input: Record<string, unknown>) => createInstance(ctx.prisma, actor(MEMBER), {
    catalogEntryId: 'entry-1', scopeType: 'user', scopeId: MEMBER, urlSafety: { resolveHost: publicDns }, ...input,
  })
  await assert.rejects(install({ connectionFields: acme, transportConfig: { transport: 'http', url: otherUrl } }),
    (error: unknown) => error instanceof McpInstanceError && /connection details/.test(error.message))
  await assert.rejects(install({}), refusedWith('required'))
  // And an ordinary row takes no fields at all.
  const plain = makeAppConnectStub({ instance: null })
  await assert.rejects(createInstance(plain.ctx.prisma, actor(MEMBER), {
    catalogEntryId: 'entry-1', scopeType: 'user', scopeId: MEMBER, connectionFields: acme,
  }), McpInstanceError)
})

test('an existing connectionId is reached only by naming its own address, while a new connect allows another address in the same scope', async () => {
  const existing = instanceRow({ scopeType: 'team', scopeId: TEAM, transportConfig: { transport: 'http', url: acmeUrl } })
  const stub = makeAppConnectStub({ entry: templated(), instance: existing, instanceAtScope: existing, actorId: OTHER })
  stub.ctx.oauth.resolveHost = publicDns
  stub.ctx.oauth.connectionFields = { ...acme, instance: 'globex' }
  await assert.rejects(
    resolveConnection(stub.ctx, 'entry-1', 'team', TEAM, templated(), '', undefined, existing.id),
    refusedWith('different'),
  )
  stub.ctx.oauth.connectionFields = acme
  assert.equal(
    (await resolveConnection(stub.ctx, 'entry-1', 'team', TEAM, templated(), '', undefined, existing.id)).instance.id,
    existing.id,
  )
  assert.equal(stub.created.length, 0)

  // Connecting without connectionId creates another connection at a second address in the same scope.
  const second = makeAppConnectStub({ entry: templated(), instance: null, instanceAtScope: existing, role: 'owner' })
  second.ctx.oauth.resolveHost = publicDns
  second.ctx.oauth.connectionFields = { ...acme, instance: 'globex' }
  const created = await resolveConnection(second.ctx, 'entry-1', 'team', TEAM, templated())
  assert.equal(created.instance.id, 'instance-new')
  assert.equal(second.created.length, 1)
  assert.deepEqual(second.created[0]?.transportConfig, { transport: 'http', url: otherUrl })
})

// ─── One person's address, one person's credential ─────────────────────────

const vaultHarness = () => {
  const vault = new Map<string, string>()
  const store = { put: async (bundle: { accessToken: string }) => {
    const ref = `secret_${vault.size + 1}`
    vault.set(ref, bundle.accessToken)
    return ref
  } }
  const prisma = {
    mcpServerInstance: { update: async () => ({}) },
    mcpServerCredentialOverride: { upsert: async () => ({}) },
  } as unknown as PrismaClient
  return { vault, store, prisma }
}

test('a key is sealed with the address its person typed, and sent only to that address', async () => {
  const { vault, store, prisma } = vaultHarness()
  const shared = { id: 'sn-team', scopeType: 'team' as const, scopeId: TEAM,
    transportConfig: { transport: 'http', url: acmeUrl } }
  const ben = (connectionFields: unknown) => storeInstanceSecret(prisma, store, {
    instance: shared, userId: 'ben', access: { role: 'member', teamIds: [TEAM] }, authMethod: 'api_key',
    authConfig: templated('api_key').authConfig, defaultTransportConfig: remote, secret: 'ben-key', connectionFields,
    urlSafety: { resolveHost: publicDns },
  })
  // Ben's key may not ride on the team's connection without his own address, nor with another one.
  await assert.rejects(ben(undefined), refusedWith('required'))
  await assert.rejects(ben({ ...acme, instance: 'globex' }), refusedWith('different'))
  assert.equal(vault.size, 0)
  const stored = await ben(acme)
  assert.equal(stored.placement, 'user_override')
  const sealed = vault.get(stored.credentialRef) ?? ''
  assert.deepEqual(JSON.parse(sealed), { ...acme, apiKey: 'ben-key' })

  const sent = buildAuthorizedTransport({ catalogDefaultTransportConfig: remote,
    instanceTransportConfig: shared.transportConfig, authConfig: templated('api_key').authConfig, secret: sealed })
  assert.deepEqual(sent, { transport: 'http', url: acmeUrl, headers: { 'x-sn-key': 'ben-key' } })
  // The same credential at any other address is refused, never sent.
  assert.throws(() => buildAuthorizedTransport({ catalogDefaultTransportConfig: remote,
    instanceTransportConfig: { transport: 'http', url: otherUrl }, authConfig: templated('api_key').authConfig,
    secret: sealed }), McpInstanceError)
  assert.throws(() => credentialForRemoteAddress(remote, { transport: 'http', url: acmeUrl }, 'bare-unsealed-key'),
    McpInstanceError)
  // A row that is not templated passes its secret through unchanged.
  assert.equal(credentialForRemoteAddress({ transport: 'http', url: acmeUrl }, { transport: 'http', url: acmeUrl },
    'plain'), 'plain')
})

// ─── Sign-in ────────────────────────────────────────────────────────────────

const authorizationServer = 'https://auth.service-now.test'
const oauthServer = () => {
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
      return Response.json({
        authorization_endpoint: `${authorizationServer}/authorize`, token_endpoint: `${authorizationServer}/token`,
        registration_endpoint: `${authorizationServer}/register`, code_challenge_methods_supported: ['S256'],
      })
    }
    if (init?.method === 'POST' && url === `${authorizationServer}/register`) {
      return Response.json({ client_id: 'servicenow-test-client' }, { status: 201 })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  return { fetched, fetchImpl }
}

test('a sign-in binds the filled address and carries its fields to the callback', async () => {
  const { fetched, fetchImpl } = oauthServer()
  const connection = instanceRow({ transportConfig: { transport: 'http', url: acmeUrl } })
  const stub = makeAppConnectStub({ entry: templated('oauth2'), instance: connection, role: 'owner',
    oauthDiscovery: { fetchImpl, resolveHost: publicDns } })
  stub.ctx.oauth.resolveHost = publicDns
  const entry = { id: 'entry-1', label: 'ServiceNow', authMethod: 'oauth2' as const, defaultTransportConfig: remote }

  // Values for another instance are refused before any discovery request is made.
  stub.ctx.oauth.connectionFields = { ...acme, instance: 'globex' }
  await assert.rejects(runConnectHandshake(stub.ctx, entry, connection, { reauthorize: true }), refusedWith('different'))
  assert.deepEqual(fetched, [])

  stub.ctx.oauth.connectionFields = acme
  const outcome = await runConnectHandshake(stub.ctx, entry, connection, { reauthorize: true })
  assert.equal(outcome.status, 'authorize')
  const state = new URL(outcome.status === 'authorize' ? outcome.authorizationUrl : '').searchParams.get('state') ?? ''
  const record = await stub.ctx.oauth.stateStore!.peek(state)
  assert.equal(record?.transportUrl, acmeUrl)
  assert.deepEqual(record?.connectionFields, acme)
})
