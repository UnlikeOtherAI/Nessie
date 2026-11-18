import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  ConnectionFieldsError,
  createInMemoryStateStore,
  createPgSecretResolver,
  createPgSecretStore,
  McpOAuthError,
  type McpCatalogEntryRow,
} from '../src/index.js'
import { createStandIn } from './api-app-stand-in.js'
import {
  actorContext, baseInstance, completeOAuth, makePrismaStub, oauthCatalogEntry, offlineProbe, publicResolver,
  startOAuth, USER_A,
} from './mcp-oauth-fixture.js'
import { apiAppTransport } from './api-app-fixtures.js'

/**
 * An API app that signs in with OAuth at the customer's own address
 * (Zendesk), through the shared start, callback, vault and refresh. The
 * authorization and token servers are stand-ins; no real Zendesk account was
 * used.
 */

const zendeskEntry: McpCatalogEntryRow = {
  ...oauthCatalogEntry,
  id: 'catalog-zendesk', name: 'zendesk', label: 'Zendesk',
  authConfig: {
    method: 'oauth2',
    authorizationUrl: 'https://{subdomain}.zendesk.com/oauth/authorizations/new',
    tokenUrl: 'https://{subdomain}.zendesk.com/oauth/tokens',
    scopes: ['read', 'tickets:write'], resourceIndicator: false, clientSource: 'operator_or_instance',
  },
  defaultTransportConfig: apiAppTransport('zendesk'),
}
const personal = { ...baseInstance, catalogEntryId: zendeskEntry.id, scopeType: 'user' as const, scopeId: USER_A }
const callbackUrl = 'https://api.nessie.example/api/mcp/oauth/callback'
const operator = { operatorClients: [{ issuer: 'https://{subdomain}.zendesk.com', clientId: 'nessie-global' }] }
const vendor = createStandIn()

/** The encrypted vault's own code over an in-memory table, so sealing and refresh are the real ones. */
const memoryVault = () => {
  const rows = new Map<string, { ref: string; ciphertext: string; iv: string; authTag: string }>()
  const table = {
    create: async ({ data }: { data: { ref: string; ciphertext: string; iv: string; authTag: string } }) => {
      rows.set(data.ref, { ...data })
      return data
    },
    findUnique: async ({ where }: { where: { ref: string } }) => rows.get(where.ref) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, string>; data: Record<string, string> }) => {
      const row = rows.get(where.ref ?? '')
      if (!row || row.ciphertext !== where.ciphertext) return { count: 0 }
      rows.set(row.ref, { ...row, ...data })
      return { count: 1 }
    },
  }
  const db = {
    mcpOAuthSecret: table,
    $transaction: async <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
      work({ mcpOAuthSecret: table, $executeRaw: async () => 0 } as unknown as Prisma.TransactionClient),
  } as unknown as PrismaClient
  return { db, rows, store: createPgSecretStore(db, 'api-app-oauth-test-key') }
}

test('the sign-in addresses are filled from the subdomain, and the operator client is keyed by the template', async () => {
  const { prisma } = makePrismaStub({ instance: personal, catalogEntry: zendeskEntry })
  const store = createInMemoryStateStore()
  const result = await startOAuth({ prisma, store, instanceId: personal.id, actorContext, callbackUrl,
    resolveHost: publicResolver, clientResolution: operator, connectionFields: { subdomain: 'ACME-Support' } })
  const url = new URL(result.authorizationUrl)
  assert.equal(`${url.origin}${url.pathname}`, 'https://acme-support.zendesk.com/oauth/authorizations/new')
  assert.equal(url.searchParams.get('client_id'), 'nessie-global')
  assert.equal(url.searchParams.get('scope'), 'read tickets:write')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('resource'), null)
  const record = await store.peek(result.state)
  assert.equal(record?.tokenEndpoint, 'https://acme-support.zendesk.com/oauth/tokens')
  assert.deepEqual(record?.connectionFields, { subdomain: 'acme-support' })
})

test('a sign-in without a usable subdomain is refused before any state is written', async () => {
  const { prisma } = makePrismaStub({ instance: personal, catalogEntry: zendeskEntry })
  const store = createInMemoryStateStore()
  const start = (connectionFields: unknown, resolveHost = publicResolver) => startOAuth({ prisma, store,
    instanceId: personal.id, actorContext, callbackUrl, resolveHost, clientResolution: operator, connectionFields })
  for (const [fields, code] of [[undefined, 'required'], [{ subdomain: 'acme.evil.example' }, 'invalid'],
    [{ subdomain: 'acme', region: 'eu' }, 'unknown']] as const) {
    await assert.rejects(start(fields), (error: unknown) => error instanceof ConnectionFieldsError
      && error.issues.some((issue) => issue.code === code), JSON.stringify(fields))
  }
  await assert.rejects(start({ subdomain: 'acme' }, async () => ['10.1.2.3']),
    (error: unknown) => error instanceof ConnectionFieldsError && error.issues[0]?.code === 'unreachable')
})

test('a person\'s own client signs in only where it was made', async () => {
  const own = JSON.stringify({ clientId: 'acme-own', clientSecret: 'own-secret', connectionFields: { subdomain: 'acme' } })
  const instance = { ...personal, transportConfig: { oauthClientRef: 'secret_own' } }
  const { prisma } = makePrismaStub({ instance, catalogEntry: zendeskEntry })
  const secretResolver = { resolve: async (ref: string) => (ref === 'secret_own' ? own : null) }
  const store = createInMemoryStateStore()
  const reused = await startOAuth({ prisma, store, instanceId: instance.id, actorContext, callbackUrl,
    resolveHost: publicResolver, secretResolver })
  const url = new URL(reused.authorizationUrl)
  assert.deepEqual([url.host, url.searchParams.get('client_id')], ['acme.zendesk.com', 'acme-own'])
  await assert.rejects(startOAuth({ prisma, store, instanceId: instance.id, actorContext, callbackUrl,
    resolveHost: publicResolver, secretResolver, connectionFields: { subdomain: 'beta' } }),
  (error: unknown) => error instanceof McpOAuthError && error.code === 'oauth_needs_client')
})

test('the callback seals the subdomain with the token, and the check calls that account', async () => {
  const { prisma } = makePrismaStub({ instance: personal, catalogEntry: zendeskEntry })
  const vault = memoryVault()
  const store = createInMemoryStateStore()
  const { state } = await startOAuth({ prisma, store, instanceId: personal.id, actorContext, callbackUrl,
    resolveHost: publicResolver, clientResolution: operator, connectionFields: { subdomain: 'acme' } })
  vendor.reset(vendor.json(200, { user: { id: 1, name: 'Agent' } }))
  const exchanged: string[] = []
  await completeOAuth({ prisma, store, state, code: 'code-1', callbackUrl, resolveHost: publicResolver,
    secretStore: { put: vault.store.put },
    secretResolver: createPgSecretResolver(vault.db, 'api-app-oauth-test-key'),
    tokenExchange: async (params) => {
      exchanged.push(params.tokenUrl)
      return { accessToken: 'zd-access', refreshToken: 'zd-refresh', expiresIn: 1800 }
    },
    managerFactory: offlineProbe(), xeroHttp: vendor.http })
  assert.deepEqual(exchanged, ['https://acme.zendesk.com/oauth/tokens'])
  assert.deepEqual(vendor.seen.map((request) => [request.host, request.path, request.headers.authorization]),
    [['acme.zendesk.com', '/api/v2/users/me', 'Bearer zd-access']])
})

test('a refresh keeps the subdomain the token was issued for', async () => {
  const vault = memoryVault()
  // The refresh guard resolves DNS itself, so the token address here is a literal public address.
  const ref = await vault.store.put({ accessToken: 'zd-old', refreshToken: 'zd-refresh', expiresIn: -60,
    tokenEndpoint: 'https://93.184.216.34/oauth/tokens', clientId: 'nessie-global',
    connectionFields: { subdomain: 'acme' } })
  const refreshes: string[] = []
  const resolver = createPgSecretResolver(vault.db, 'api-app-oauth-test-key', { fetchImpl: async (url, init) => {
    refreshes.push(`${String(url)} ${String(init?.body)}`)
    return new Response(JSON.stringify({ access_token: 'zd-new', refresh_token: 'zd-refresh-2', expires_in: 1800 }),
      { status: 200, headers: { 'content-type': 'application/json' } })
  } })
  assert.deepEqual(JSON.parse(await resolver.resolve(ref) ?? ''), { subdomain: 'acme', apiKey: 'zd-new' })
  assert.equal(refreshes.length, 1)
  assert.match(refreshes[0] ?? '', /grant_type=refresh_token&refresh_token=zd-refresh/)
  // Still fresh: the second read returns the stored envelope without another refresh.
  assert.deepEqual(JSON.parse(await resolver.resolve(ref) ?? ''), { subdomain: 'acme', apiKey: 'zd-new' })
  assert.equal(refreshes.length, 1)
})
