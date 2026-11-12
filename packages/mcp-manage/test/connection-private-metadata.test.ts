import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { connectionAuth, connectionAuthBinding } from '../src/connection-auth.js'
import { protectInstanceTransport, publicInstanceTransport,
  readInstanceTransportConfig } from '../src/instance-transport-storage.js'
import { buildStoredInstanceTransport, resolveProbeTransport } from '../src/mcp-instance-probe.js'
import type { SecretStore } from '../src/mcp-oauth.js'
import { instanceRow } from './app-connect-test-support.js'

test('discovered auth is private and expires when its endpoint or declared configuration changes', () => {
  const catalog = { authMethod: 'none', authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } }
  const instance = instanceRow({ transportConfig: { url: 'https://93.184.216.35/mcp', transport: 'http' } })
  instance.discoveredAuth = { binding: connectionAuthBinding(instance, catalog), method: 'bearer' }
  assert.equal(connectionAuth(instance, catalog).authMethod, 'bearer')
  assert.equal(catalog.authMethod, 'none')
  assert.equal(connectionAuth(instanceRow(), catalog).authMethod, 'none')
  assert.equal(connectionAuth({ ...instance, transportConfig: {} }, catalog).authMethod, 'none')
  assert.equal(connectionAuth({ ...instance, transportSecretRef: 'new-ref' }, catalog).authMethod, 'none')
  assert.equal(connectionAuth(instance, { ...catalog, authMethod: 'basic' }).authMethod, 'basic')
})

test('private transport storage binds owner and destination and round-trips custom credentials', async () => {
  const instance = instanceRow()
  const config = { transport: 'http', url: 'https://93.184.216.34/mcp?tenant_secret=query-token#private',
    headers: { Authorization: 'Bearer bearer-token', Cookie: 'cookie-token', 'X-Custom': 'custom-token' } }
  let stored = ''
  const tx = {} as Prisma.TransactionClient
  const store: SecretStore = {
    put: async () => { throw new Error('Must join the instance transaction') },
    putInTransaction: async (actual, input) => {
      assert.equal(actual, tx); stored = input.accessToken; return 'secret_mcp_fixture'
    },
  }
  const protectedConfig = await protectInstanceTransport(tx, instance, config, store)
  assert.deepEqual(protectedConfig.transportConfig, { transport: 'http', url: 'https://93.184.216.34/mcp' })
  assert.ok(!JSON.stringify(protectedConfig).includes('token'))
  const saved = { ...instance, ...protectedConfig }
  const resolver = { resolve: async () => stored }
  assert.deepEqual(await readInstanceTransportConfig(saved, resolver), config)
  assert.deepEqual(await readInstanceTransportConfig({ ...saved,
    transportConfig: { url: 'https://93.184.216.34/mcp', transport: 'http' } }, resolver), config,
  'JSONB key ordering does not break the binding')
  for (const substituted of [{ id: 'someone-else' }, { organizationId: 'another-org' },
    { transportConfig: { transport: 'http', url: 'https://93.184.216.35/mcp' } }]) {
    await assert.rejects(readInstanceTransportConfig({ ...saved, ...substituted }, resolver), /unavailable/)
  }
  await assert.rejects(readInstanceTransportConfig(saved, { resolve: async () => null }), /unavailable/)
  await assert.rejects(protectInstanceTransport(tx, instance, config), /unavailable/)
  const catalog = { authMethod: 'none', authConfig: { method: 'none' }, defaultTransportConfig: {} }
  assert.deepEqual(await buildStoredInstanceTransport(saved, catalog, null, resolver), config)
})

test('safe read transport permits no custom headers, process secrets, URL credentials or extra fields', () => {
  const serialized = JSON.stringify(publicInstanceTransport({ transport: 'http',
    url: 'https://user:password@93.184.216.34/mcp?secret=secret#secret',
    headers: { Custom: 'secret' }, args: ['secret'], env: { CUSTOM: 'secret' }, provider: 'secret', arbitrary: 'secret' }))
  assert.equal(serialized, JSON.stringify({ transport: 'http', url: 'https://93.184.216.34/mcp' }))
  assert.deepEqual(publicInstanceTransport({ transport: 'secret', provider: 'secret' }), {})
})

test('validated first-party organisation choices remain readable and can change without losing private config', async () => {
  const tenant = { id: 'org-one', name: 'First organisation' }
  const other = { id: 'org-two', name: 'Second organisation' }
  const publicConfig = { tenant, resources: [tenant, other] }
  assert.deepEqual(publicInstanceTransport(publicConfig), publicConfig)
  const instance = instanceRow({ transportConfig: publicConfig })
  let stored = ''
  const store: SecretStore = { put: async () => 'unused', putInTransaction: async (_tx, input) => {
    stored = input.accessToken; return 'secret_mcp_transport'
  } }
  const protectedConfig = await protectInstanceTransport({} as Prisma.TransactionClient, instance,
    { ...publicConfig, oauthClientRef: 'secret_mcp_client' }, store)
  const changed = { ...instance, ...protectedConfig, transportConfig: { ...publicConfig, tenant: other } }
  assert.deepEqual(await readInstanceTransportConfig(changed, { resolve: async () => stored }),
    { ...publicConfig, tenant: other, oauthClientRef: 'secret_mcp_client' })
})

test('Basic auth is applied identically to the probe and call transports', async () => {
  const instance = instanceRow({ credentialRef: 'secret_mcp_basic' })
  const catalog = { authMethod: 'basic', authConfig: { method: 'basic' },
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } }
  const secret = 'alice:synthetic-password'
  const resolver = { resolve: async () => secret }
  const probe = await resolveProbeTransport(instance, catalog, resolver)
  assert.deepEqual(probe, await buildStoredInstanceTransport(instance, catalog, secret, resolver))
  assert.equal(probe.transport, 'http')
  if (probe.transport === 'http') assert.equal(probe.headers?.Authorization,
    `Basic ${Buffer.from(secret).toString('base64')}`)
})
