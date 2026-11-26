import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import {
  ConnectionFieldsError,
  MCP_CREDENTIAL_ERROR_CODES,
  McpCredentialError,
  storeInstanceSecret,
} from '../src/index.js'

const instance = {
  id: 'instance-1',
  scopeId: 'channel-1',
  scopeType: 'channel' as const,
}

test('only an API key may become a shared instance credential', async () => {
  let stored = 0
  const prisma = {
    mcpServerInstance: { update: async () => ({}) },
  } as unknown as PrismaClient

  await assert.rejects(
    storeInstanceSecret(prisma, {
      put: async () => {
        stored += 1
        return 'secret_should_not_exist'
      },
    }, {
      access: { role: 'owner', channelIds: ['channel-1'] },
      authMethod: 'oauth2',
      defaultTransportConfig: {}, authConfig: { method: 'oauth2' },
      instance,
      secret: 'oauth-access-token',
      shared: true,
      userId: 'user-1',
    }),
    (error: unknown) =>
      error instanceof McpCredentialError
      && error.code === MCP_CREDENTIAL_ERROR_CODES.SHARED_CREDENTIAL_AUTH_FORBIDDEN,
  )
  assert.equal(stored, 0)
})

test('Odoo stores the server, database and key together for the existing credential placement', async () => {
  let stored: unknown
  const writes: unknown[] = []
  const prisma = {
    mcpServerInstance: { update: async (args: unknown) => { writes.push(args) } },
  } as unknown as PrismaClient
  const result = await storeInstanceSecret(prisma, { put: async bundle => { stored = bundle; return 'secret_odoo' } }, {
    instance: { id: 'odoo', scopeType: 'user', scopeId: 'person' }, userId: 'person', access: { role: 'member' },
    authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
    defaultTransportConfig: { transport: 'first_party', provider: 'odoo' }, secret: 'synthetic-key',
    connectionFields: { baseUrl: 'https://odoo.example.com', database: 'CaseSensitiveDB' },
    urlSafety: { resolveHost: async () => ['93.184.216.34'] },
  })
  assert.deepEqual(result, { placement: 'instance', credentialRef: 'secret_odoo' })
  assert.deepEqual(JSON.parse((stored as { accessToken: string }).accessToken), {
    baseUrl: 'https://odoo.example.com', database: 'CaseSensitiveDB', apiKey: 'synthetic-key',
  })
  assert.deepEqual(writes, [{ where: { id: 'odoo', scopeType: 'user', scopeId: 'person' },
    data: { credentialRef: 'secret_odoo' } }])
})

test('Odoo secret-only cards and unsafe destinations cannot replace a sealed connection', async () => {
  const prisma = {} as PrismaClient
  const base = {
    instance: { id: 'odoo', scopeType: 'user' as const, scopeId: 'person' }, userId: 'person', access: { role: 'member' as const },
    authMethod: 'api_key', authConfig: { method: 'api_key', headerName: 'Authorization', valuePrefix: 'Bearer ' },
    defaultTransportConfig: { transport: 'first_party', provider: 'odoo' }, secret: 'synthetic-key',
  }
  const vault = { put: async () => { assert.fail('a refused configuration never reaches the vault') } }
  const fieldsRefused = (key: string, code: string) => (error: unknown) => error instanceof ConnectionFieldsError
    && error.issues.some((issue) => issue.key === key && issue.code === code)
  await assert.rejects(storeInstanceSecret(prisma, vault, base), fieldsRefused('baseUrl', 'required'))
  await assert.rejects(storeInstanceSecret(prisma, vault, { ...base,
    connectionFields: { baseUrl: 'https://odoo.example.com' }, urlSafety: { resolveHost: async () => ['127.0.0.1'] },
  }), fieldsRefused('baseUrl', 'unreachable'))
  await assert.rejects(storeInstanceSecret(prisma, vault, { ...base, defaultTransportConfig: {},
    connectionFields: { baseUrl: 'https://odoo.example.com' },
  }), /takes no connection details/)
})

test('an authorized manager may deliberately share an API key', async () => {
  const writes: unknown[] = []
  const prisma = {
    mcpServerInstance: {
      update: async (write: unknown) => {
        writes.push(write)
        return {}
      },
    },
  } as unknown as PrismaClient

  const result = await storeInstanceSecret(prisma, {
    put: async () => 'secret_shared_key',
  }, {
    access: { role: 'owner', channelIds: ['channel-1'] },
    authMethod: 'api_key',
    defaultTransportConfig: {}, authConfig: { method: 'api_key', headerName: 'X-API-Key', valuePrefix: '' },
    instance,
    secret: 'team-api-key',
    shared: true,
    userId: 'user-1',
  })

  assert.equal(result.placement, 'shared_default')
  assert.deepEqual(writes, [{
    data: { credentialRef: 'secret_shared_key' },
    where: instance,
  }])
})

test('a method label alone cannot promote a shared credential', async () => {
  let stored = 0
  const prisma = {
    mcpServerInstance: { update: async () => ({}) },
  } as unknown as PrismaClient

  await assert.rejects(
    storeInstanceSecret(prisma, {
      put: async () => {
        stored += 1
        return 'secret_should_not_exist'
      },
    }, {
      access: { role: 'owner', channelIds: ['channel-1'] },
      authMethod: 'api_key',
      defaultTransportConfig: {}, authConfig: { method: 'bearer' },
      instance,
      secret: 'mistyped-api-key',
      shared: true,
      userId: 'user-1',
    }),
    (error: unknown) =>
      error instanceof McpCredentialError
      && error.code === MCP_CREDENTIAL_ERROR_CODES.SHARED_CREDENTIAL_AUTH_FORBIDDEN,
  )
  assert.equal(stored, 0)
})
