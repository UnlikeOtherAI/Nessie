import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  MCP_CATALOG_ERROR_CODES,
  McpCatalogError,
  REDACTED,
  canManageEntry,
  createCatalogEntry,
  deprecateCatalogEntry,
  ensureAuthConfigMatchesMethod,
  getAccessibleCatalogEntry,
  listCatalogEntries,
  publishCatalogEntry,
  redactConfigSecrets,
  updateCatalogEntry,
  updateCustomCatalogTransport,
  resolveInstanceTransport,
  type McpCatalogEntryRow,
} from '../src/index.js'
import {
  approveSubmission,
  rejectSubmission,
  submitForReview,
} from '../src/index.js'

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

// ─── In-memory catalog stub ─────────────────────────────────────────────────
//
// A small generic stub that matches Prisma `where` clauses field-by-field
// (including `OR`) so the visibility/ownership predicates the service builds
// exercise the same logic they would against Postgres.

const USER_A = '00000000-0000-4000-8000-0000000000a1'
const USER_B = '00000000-0000-4000-8000-0000000000b2'
const ADMIN = '00000000-0000-4000-8000-0000000000c3'
const ORG_A = '00000000-0000-4000-8000-00000000000a'

const actorCtx = (
  actorId: string,
  roles: string[] = [],
): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId, roles },
    tenant: { organizationId: ORG_A },
  }) as unknown as AuthorizedActionContext

const makeRow = (overrides: Partial<McpCatalogEntryRow> = {}): McpCatalogEntryRow => ({
  id: overrides.id ?? 'entry-1',
  organizationId: overrides.organizationId ?? ORG_A,
  name: overrides.name ?? 'demo-server',
  label: overrides.label ?? 'Demo Server',
  description: overrides.description ?? '',
  protocol: overrides.protocol ?? 'http',
  authMethod: overrides.authMethod ?? 'none',
  authConfig: overrides.authConfig ?? { method: 'none' },
  defaultTransportConfig: overrides.defaultTransportConfig ?? {},
  iconUrl: overrides.iconUrl ?? null,
  vendor: overrides.vendor ?? null,
  sourceUrl: overrides.sourceUrl ?? null,
  signature: overrides.signature ?? null,
  status: overrides.status ?? 'draft',
  visibility: overrides.visibility ?? 'private',
  ownerUserId: overrides.ownerUserId ?? USER_A,
  submittedAt: overrides.submittedAt ?? null,
  reviewedAt: overrides.reviewedAt ?? null,
  reviewedBy: overrides.reviewedBy ?? null,
  rejectionReason: overrides.rejectionReason ?? null,
  createdBy: overrides.createdBy ?? USER_A,
  createdAt: overrides.createdAt ?? new Date('2026-01-01T00:00:00Z'),
  updatedAt: overrides.updatedAt ?? new Date('2026-01-01T00:00:00Z'),
})

const matchesWhere = (row: McpCatalogEntryRow, where: Record<string, unknown>): boolean => {
  for (const [key, value] of Object.entries(where)) {
    if (key === 'appSource') continue
    if (key === 'defaultTransportConfig' && typeof value === 'object' && value !== null && 'equals' in value) {
      if (JSON.stringify(row.defaultTransportConfig) !== JSON.stringify(value.equals)) return false
      continue
    }
    if (key === 'OR') {
      const ok = (value as Array<Record<string, unknown>>).some((clause) =>
        matchesWhere(row, clause),
      )
      if (!ok) return false
      continue
    }
    if ((row as unknown as Record<string, unknown>)[key] !== value) return false
  }
  return true
}

type CatalogStub = { prisma: PrismaClient; rows: Map<string, McpCatalogEntryRow> }

const makeStub = (
  initial: McpCatalogEntryRow[],
  superAdminIds: string[] = [],
  source: 'custom' | 'mcp_registry' = 'custom',
): CatalogStub => {
  const rows = new Map(initial.map((row) => [row.id, row]))
  const prisma = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        ({ superAdmin: superAdminIds.includes(where.id) }),
    },
    mcpCatalogEntry: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = rows.get(where.id)
        return row ? { ...row, appSource: source } : null
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        [...rows.values()].find((row) => matchesWhere(row, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        [...rows.values()].filter((row) => matchesWhere(row, where ?? {})),
      update: async ({
        where,
        data,
      }: {
        where: { id: string }
        data: Record<string, unknown>
      }) => {
        const existing = rows.get(where.id)
        if (!existing) throw new Error(`row ${where.id} missing`)
        const next = { ...existing, ...data } as McpCatalogEntryRow
        rows.set(where.id, next)
        return next
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>
        data: Record<string, unknown>
      }) => {
        const matched = [...rows.values()].filter((row) => matchesWhere(row, where))
        for (const row of matched) rows.set(row.id, { ...row, ...data } as McpCatalogEntryRow)
        return { count: matched.length }
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = makeRow(data as Partial<McpCatalogEntryRow>)
        const id = (data.id as string | undefined) ?? `entry-${rows.size + 1}`
        const next = { ...row, id }
        rows.set(id, next)
        return next
      },
    },
  }
  return { prisma: prisma as unknown as PrismaClient, rows }
}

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

test('custom transport correction preserves the destination and connection defaults', async () => {
  const original = makeRow({
    protocol: 'sse',
    status: 'published',
    visibility: 'public',
    defaultTransportConfig: {
      transport: 'sse',
      url: 'https://1.1.1.1/mcp',
      headers: { Authorization: 'fixture-only' },
    },
  })
  const { prisma, rows } = makeStub([original])
  await updateCustomCatalogTransport(prisma, actorCtx(USER_A), original.id, 'http')
  const saved = rows.get(original.id)
  assert.equal(saved?.protocol, 'http')
  assert.deepEqual(saved?.defaultTransportConfig, {
    transport: 'http',
    url: 'https://1.1.1.1/mcp',
    headers: { Authorization: 'fixture-only' },
  })
  const resolved = resolveInstanceTransport(
    { transportConfig: {} } as Parameters<typeof resolveInstanceTransport>[0],
    { defaultTransportConfig: saved?.defaultTransportConfig },
  )
  assert.equal(resolved.transport, 'http')
  if (resolved.transport === 'http') assert.equal(resolved.url, 'https://1.1.1.1/mcp')
})

test('custom transport correction refuses other owners and registry entries', async () => {
  const row = makeRow({
    status: 'published', visibility: 'public', ownerUserId: USER_A,
    defaultTransportConfig: { transport: 'sse', url: 'https://1.1.1.1/mcp' },
  })
  const { prisma } = makeStub([row])
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_B), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
  const registry = makeStub([row], [], 'mcp_registry')
  await assert.rejects(
    () => updateCustomCatalogTransport(registry.prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

test('custom transport correction refuses an unsafe saved endpoint', async () => {
  const row = makeRow({
    defaultTransportConfig: { transport: 'sse', url: 'http://127.0.0.1:5454/mcp' },
  })
  const { prisma, rows } = makeStub([row])
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.TRANSPORT_CONFIG_INVALID,
  )
  assert.equal(rows.get(row.id)?.protocol, row.protocol)
})

test('custom transport correction does not restore a concurrent destination change', async () => {
  const row = makeRow({
    defaultTransportConfig: { transport: 'sse', url: 'https://1.1.1.1/mcp' },
  })
  const { prisma, rows } = makeStub([row])
  const originalUpdateMany = prisma.mcpCatalogEntry.updateMany.bind(prisma.mcpCatalogEntry)
  ;(prisma.mcpCatalogEntry as unknown as { updateMany: typeof originalUpdateMany }).updateMany = async (args) => {
    rows.set(row.id, {
      ...row,
      defaultTransportConfig: { transport: 'sse', url: 'https://9.9.9.9/mcp' },
    })
    return originalUpdateMany(args)
  }
  await assert.rejects(
    () => updateCustomCatalogTransport(prisma, actorCtx(USER_A), row.id, 'http'),
    (error: unknown) => error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
  assert.deepEqual(rows.get(row.id)?.defaultTransportConfig, {
    transport: 'sse', url: 'https://9.9.9.9/mcp',
  })
})

// ─── submit for review ──────────────────────────────────────────────────────

test('submitForReview flips a private draft to a public pending submission', async () => {
  const { prisma, rows } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  const result = await submitForReview(prisma, actorCtx(USER_A), 'entry-1')
  assert.equal(result?.status, 'pending_approval')
  assert.equal(result?.visibility, 'public')
  assert.ok(rows.get('entry-1')?.submittedAt)
})

test('submitForReview rejects submitting an already-published entry', async () => {
  const { prisma } = makeStub([makeRow({ status: 'published', ownerUserId: USER_A })])
  await assert.rejects(
    () => submitForReview(prisma, actorCtx(USER_A), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
})

// ─── approve / reject (instance super-admin) ────────────────────────────────

test('approveSubmission publishes a pending submission', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ], [ADMIN])
  const result = await approveSubmission(prisma, actorCtx(ADMIN, ['owner']), 'entry-1')
  assert.equal(result?.status, 'published')
  assert.equal(result?.visibility, 'public')
  assert.equal(result?.reviewedBy, ADMIN)
})

test('approveSubmission forbids non-superusers (even the submitter)', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => approveSubmission(prisma, actorCtx(USER_A), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

// Publishing shows a connector to every organisation on the deployment, so the
// reviewer is the instance super-admin — not whoever owns one organisation.
test('approveSubmission forbids an org owner who is not the instance super-admin', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => approveSubmission(prisma, actorCtx(ADMIN, ['owner']), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

test('approveSubmission rejects entries that are not awaiting approval', async () => {
  const { prisma } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })], [ADMIN])
  await assert.rejects(
    () => approveSubmission(prisma, actorCtx(ADMIN, ['owner']), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
})

test('rejectSubmission reverts to a private rejected draft with the reason', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ], [ADMIN])
  const result = await rejectSubmission(
    prisma,
    actorCtx(ADMIN, ['owner']),
    'entry-1',
    'Needs a clearer description',
  )
  assert.equal(result?.status, 'rejected')
  assert.equal(result?.visibility, 'private')
  assert.equal(result?.rejectionReason, 'Needs a clearer description')
  assert.equal(result?.reviewedBy, ADMIN)
})

test('rejectSubmission forbids non-superusers', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => rejectSubmission(prisma, actorCtx(USER_A), 'entry-1', 'no'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.FORBIDDEN,
  )
})

// ─── deprecate ──────────────────────────────────────────────────────────────

test('deprecateCatalogEntry marks a published entry deprecated for its owner', async () => {
  const { prisma, rows } = makeStub([makeRow({ status: 'published', ownerUserId: USER_A })])
  const result = await deprecateCatalogEntry(prisma, actorCtx(USER_A), 'entry-1')
  assert.equal(result?.status, 'deprecated')
  assert.equal(rows.get('entry-1')?.status, 'deprecated')
})

// ─── visibility-scoped listing ──────────────────────────────────────────────

test('listCatalogEntries store view returns only public published entries', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'pub', status: 'published', visibility: 'public', ownerUserId: null }),
    makeRow({ id: 'mine-draft', status: 'draft', ownerUserId: USER_B }),
    makeRow({ id: 'pending', status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(USER_B), { view: 'store' })
  assert.deepEqual(entries.map((entry) => entry.id), ['pub'])
})

test('listCatalogEntries mine view returns the actor own entries in any state', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'pub', status: 'published', visibility: 'public', ownerUserId: null }),
    makeRow({ id: 'mine-draft', status: 'draft', ownerUserId: USER_B }),
    makeRow({ id: 'mine-rejected', status: 'rejected', ownerUserId: USER_B }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(USER_B), { view: 'mine' })
  assert.deepEqual(entries.map((entry) => entry.id).sort(), ['mine-draft', 'mine-rejected'])
})

test('listCatalogEntries store view ignores a status sub-filter (no queue leak)', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'pub', status: 'published', visibility: 'public', ownerUserId: null }),
    makeRow({ id: 'pending', status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  // A non-superuser must not be able to widen the store into the review queue.
  const entries = await listCatalogEntries(prisma, actorCtx(USER_B), {
    view: 'store',
    status: 'pending_approval',
  })
  assert.deepEqual(entries.map((entry) => entry.id), ['pub'])
})

test('deprecateCatalogEntry refuses non-published entries', async () => {
  const { prisma } = makeStub([makeRow({ status: 'draft', ownerUserId: USER_A })])
  await assert.rejects(
    () => deprecateCatalogEntry(prisma, actorCtx(USER_A), 'entry-1'),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
})

test('updateCatalogEntry refuses edits while a submission is under review', async () => {
  const { prisma } = makeStub([
    makeRow({ status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
  ])
  await assert.rejects(
    () => updateCatalogEntry(prisma, actorCtx(USER_A), 'entry-1', { label: 'Sneaky' }),
    (error: unknown) =>
      error instanceof McpCatalogError
      && error.code === MCP_CATALOG_ERROR_CODES.INVALID_TRANSITION,
  )
})

test('listCatalogEntries queue view returns pending submissions', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'pending', status: 'pending_approval', visibility: 'public', ownerUserId: USER_A }),
    makeRow({ id: 'pub', status: 'published', visibility: 'public', ownerUserId: null }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(ADMIN, ['owner']), { view: 'queue' })
  assert.deepEqual(entries.map((entry) => entry.id), ['pending'])
})

// ─── Cross-tenant isolation ─────────────────────────────────────────────────
//
// An org owner is not a superuser. Catalog rows carry plaintext OAuth client
// secrets and API-key headers, so no read or management path may reach another
// organisation's rows. Instance-global rows (organizationId: null) are shared
// by design and stay reachable.

const ORG_B = '00000000-0000-4000-8000-00000000000b'

test('an owner cannot read another tenant private catalog entry', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'foreign', organizationId: ORG_B, ownerUserId: USER_B }),
  ])
  const entry = await getAccessibleCatalogEntry(prisma, actorCtx(ADMIN, ['owner']), 'foreign')
  assert.equal(entry, null)
})

test('an owner can still read an instance-global catalog entry', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'global', organizationId: null, ownerUserId: null }),
  ])
  const entry = await getAccessibleCatalogEntry(prisma, actorCtx(ADMIN, ['owner']), 'global')
  assert.equal(entry?.id, 'global')
})

test('an owner can read an entry inside their own tenant', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'mine', organizationId: ORG_A, ownerUserId: USER_A }),
  ])
  const entry = await getAccessibleCatalogEntry(prisma, actorCtx(ADMIN, ['owner']), 'mine')
  assert.equal(entry?.id, 'mine')
})

test('the all view never returns another tenant entries', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'mine', organizationId: ORG_A, ownerUserId: USER_A }),
    makeRow({ id: 'global', organizationId: null, ownerUserId: null }),
    makeRow({ id: 'foreign', organizationId: ORG_B, ownerUserId: USER_B }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(ADMIN, ['owner']), { view: 'all' })
  assert.deepEqual(entries.map((entry) => entry.id).sort(), ['global', 'mine'])
})

test('the queue view never returns another tenant submissions', async () => {
  const { prisma } = makeStub([
    makeRow({
      id: 'mine-pending',
      organizationId: ORG_A,
      status: 'pending_approval',
      visibility: 'public',
      ownerUserId: USER_A,
    }),
    makeRow({
      id: 'foreign-pending',
      organizationId: ORG_B,
      status: 'pending_approval',
      visibility: 'public',
      ownerUserId: USER_B,
    }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(ADMIN, ['owner']), { view: 'queue' })
  assert.deepEqual(entries.map((entry) => entry.id), ['mine-pending'])
})

test('the public store never returns another tenant published entries', async () => {
  const { prisma } = makeStub([
    makeRow({ id: 'mine-pub', organizationId: ORG_A, status: 'published', visibility: 'public' }),
    makeRow({
      id: 'foreign-pub',
      organizationId: ORG_B,
      status: 'published',
      visibility: 'public',
    }),
  ])
  const entries = await listCatalogEntries(prisma, actorCtx(USER_B), { view: 'store' })
  assert.deepEqual(entries.map((entry) => entry.id), ['mine-pub'])
})

test('canManageEntry refuses an owner acting on another tenant entry', async () => {
  const { prisma } = makeStub([])
  assert.equal(
    await canManageEntry(prisma, actorCtx(ADMIN, ['owner']), makeRow({ organizationId: ORG_B })),
    false,
  )
  assert.equal(
    await canManageEntry(prisma, actorCtx(ADMIN, ['owner']), makeRow({ organizationId: ORG_A })),
    true,
  )
})

// Instance-global (`organizationId: null`) rows are the deployment's own
// first-party entries and every tenant reads them, so rewriting one is
// instance administration. Being an owner of one organisation among many is
// not that; `User.superAdmin` is.
test('canManageEntry gates an instance-global entry on superAdmin, not org owner', async () => {
  // `makeRow` coalesces, so build the instance-global row explicitly.
  const globalRow: McpCatalogEntryRow = {
    ...makeRow(),
    organizationId: null,
    ownerUserId: null,
  }

  const orgOwnerOnly = makeStub([])
  assert.equal(
    await canManageEntry(orgOwnerOnly.prisma, actorCtx(ADMIN, ['owner']), globalRow),
    false,
  )

  const superAdmin = makeStub([], [ADMIN])
  assert.equal(
    await canManageEntry(superAdmin.prisma, actorCtx(ADMIN, ['owner']), globalRow),
    true,
  )
})

// ─── Secret redaction ───────────────────────────────────────────────────────

test('redactConfigSecrets masks secret values but keeps URLs and ids', () => {
  const redacted = redactConfigSecrets({
    transport: 'http',
    url: 'https://example.com/mcp',
    headers: {
      Authorization: 'Bearer sk-live-abcdef',
      'X-Api-Key': 'super-secret',
      'X-Trace-Id': 'keep-me',
    },
    tokenUrl: 'https://example.com/token',
    clientId: 'client-123',
    clientSecret: 'shhh',
  }) as Record<string, unknown>

  assert.equal(redacted.url, 'https://example.com/mcp')
  assert.equal(redacted.tokenUrl, 'https://example.com/token')
  assert.equal(redacted.clientId, 'client-123')
  assert.equal(redacted.clientSecret, REDACTED)
  const headers = redacted.headers as Record<string, unknown>
  assert.equal(headers.Authorization, REDACTED)
  assert.equal(headers['X-Api-Key'], REDACTED)
  assert.equal(headers['X-Trace-Id'], 'keep-me')
})

test('redactConfigSecrets walks nested structures', () => {
  const redacted = redactConfigSecrets({
    variants: [{ apiKey: 'a' }, { nested: { password: 'b', name: 'keep' } }],
  }) as { variants: Array<Record<string, unknown>> }

  assert.equal(redacted.variants[0]?.apiKey, REDACTED)
  const nested = redacted.variants[1]?.nested as Record<string, unknown>
  assert.equal(nested.password, REDACTED)
  assert.equal(nested.name, 'keep')
})
