import assert from 'node:assert/strict'
import test from 'node:test'

import { MCP_CATALOG_ERROR_CODES, McpCatalogError, REDACTED, approveSubmission, canManageEntry, deprecateCatalogEntry, getAccessibleCatalogEntry, listCatalogEntries, redactConfigSecrets, rejectSubmission, submitForReview, updateCatalogEntry, type McpCatalogEntryRow } from '../src/index.js'
import { actorCtx, makeRow, makeStub, ADMIN, ORG_A, USER_A, USER_B } from './mcp-catalog-fixture.js'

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
