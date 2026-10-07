import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MCP_CATALOG_ERROR_CODES,
  McpCatalogError,
  createCatalogEntry,
  ensureAuthConfigMatchesMethod,
  getAccessibleCatalogEntry,
  publishCatalogEntry,
  updateCatalogEntry,
} from '../src/index.js'
import { actorCtx, makeRow, makeStub, ADMIN, USER_A, USER_B } from './mcp-catalog-fixture.js'

test('ensureAuthConfigMatchesMethod returns parsed config when method matches', () => {
  const result = ensureAuthConfigMatchesMethod('api_key', {
    method: 'api_key',
    headerName: 'X-API-Key',
    valuePrefix: '',
  })
  assert.equal(result.method, 'api_key')
  if (result.method === 'api_key') {
    assert.equal(result.headerName, 'X-API-Key')
  }
})

test('ensureAuthConfigMatchesMethod parses oauth2 with defaulted scopes', () => {
  const result = ensureAuthConfigMatchesMethod('oauth2', {
    method: 'oauth2',
    authorizationUrl: 'https://example.com/auth',
    tokenUrl: 'https://example.com/token',
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
  })
  assert.equal(result.method, 'oauth2')
  if (result.method === 'oauth2') {
    assert.deepEqual(result.scopes, [])
  }
})

test('ensureAuthConfigMatchesMethod rejects shape mismatch', () => {
  assert.throws(
    () => ensureAuthConfigMatchesMethod('api_key', { method: 'api_key' }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.AUTH_CONFIG_INVALID,
  )
})

test('ensureAuthConfigMatchesMethod rejects method mismatch', () => {
  assert.throws(
    () => ensureAuthConfigMatchesMethod('bearer', { method: 'none' }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.AUTH_METHOD_MISMATCH,
  )
})

test('createCatalogEntry rejects user-authored stdio connectors', async () => {
  const { prisma } = makeStub([])
  await assert.rejects(
    () => createCatalogEntry(prisma, actorCtx(USER_A), {
      name: 'stdio-tool',
      label: 'Stdio Tool',
      protocol: 'stdio',
      authMethod: 'none',
      authConfig: { method: 'none' },
      defaultTransportConfig: { transport: 'stdio', command: 'node' },
    }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
})

test('createCatalogEntry rejects MCP HTTP URLs that target local networks', async () => {
  const { prisma } = makeStub([])
  await assert.rejects(
    () => createCatalogEntry(prisma, actorCtx(USER_A), {
      name: 'local-tool',
      label: 'Local Tool',
      protocol: 'http',
      authMethod: 'none',
      authConfig: { method: 'none' },
      defaultTransportConfig: {
        transport: 'http',
        url: 'http://127.0.0.1:5454/mcp',
      },
    }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
})

// ─── create ─────────────────────────────────────────────────────────────────

test('createCatalogEntry starts private + draft, owned by the author', async () => {
  const { prisma } = makeStub([])
  const entry = await createCatalogEntry(prisma, actorCtx(USER_A), {
    name: 'my-tool',
    label: 'My Tool',
    protocol: 'http',
    authMethod: 'none',
    authConfig: { method: 'none' },
  })
  assert.equal(entry.visibility, 'private')
  assert.equal(entry.status, 'draft')
  assert.equal(entry.ownerUserId, USER_A)
  assert.equal(entry.createdBy, USER_A)
})

test('createCatalogEntry with publish inserts the app already shared with the organisation', async () => {
  const { prisma, rows } = makeStub([])
  const entry = await createCatalogEntry(
    prisma,
    actorCtx(USER_A),
    {
      name: 'kilo-support',
      label: 'Kilo support',
      protocol: 'http',
      authMethod: 'none',
      authConfig: { method: 'none' },
    },
    { publish: true },
  )
  assert.equal(entry.visibility, 'public')
  assert.equal(entry.status, 'published')
  assert.equal(entry.ownerUserId, USER_A)
  // One row — no private draft left beside it for a refused name to strand.
  assert.equal(rows.size, 1)
})

// ─── private self-publish ─────────────────────────────────────────────────

test('publishCatalogEntry shares a private draft with the whole organisation', async () => {
  const { prisma, rows } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  const result = await publishCatalogEntry(prisma, actorCtx(USER_A), 'entry-1')
  assert.equal(result?.status, 'published')
  assert.equal(rows.get('entry-1')?.status, 'published')
  assert.equal(rows.get('entry-1')?.visibility, 'public')
  // A colleague can now read it, which is what puts it on their `/admin/apps`.
  assert.equal((await getAccessibleCatalogEntry(prisma, actorCtx(USER_B), 'entry-1'))?.id, 'entry-1')
})

test('publishCatalogEntry shares a legacy private published entry, and is idempotent after', async () => {
  const { prisma, rows } = makeStub([makeRow({ status: 'published', ownerUserId: USER_A })])
  await publishCatalogEntry(prisma, actorCtx(USER_A), 'entry-1')
  assert.equal(rows.get('entry-1')?.visibility, 'public')
  const again = await publishCatalogEntry(prisma, actorCtx(USER_A), 'entry-1')
  assert.equal(again?.visibility, 'public')
})

test('publishCatalogEntry reports a same-name public app in the organisation as a duplicate', async () => {
  const { prisma } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  ;(prisma.mcpCatalogEntry as unknown as { updateMany: () => Promise<never> }).updateMany =
    async () => { throw Object.assign(new Error('unique'), { code: 'P2002' }) }
  await assert.rejects(
    () => publishCatalogEntry(prisma, actorCtx(USER_A), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.DUPLICATE_NAME,
  )
})

test('publishCatalogEntry refuses public entries (use the review flow)', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => publishCatalogEntry(prisma, actorCtx(USER_A), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
})

test('publishCatalogEntry returns null when the entry is not visible to the actor', async () => {
  const { prisma } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  const result = await publishCatalogEntry(prisma, actorCtx(USER_B), 'entry-1')
  assert.equal(result, null)
})

test('publishCatalogEntry lets a superuser publish any private draft', async () => {
  const { prisma } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  const result = await publishCatalogEntry(prisma, actorCtx(ADMIN, ['owner']), 'entry-1')
  assert.equal(result?.status, 'published')
})

// ─── update permission ──────────────────────────────────────────────────────

test('updateCatalogEntry forbids a non-owner editing a public published entry', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'published', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => updateCatalogEntry(prisma, actorCtx(USER_B), 'entry-1', { label: 'Hijack' }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

