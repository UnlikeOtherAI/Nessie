import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { refreshDashboardDataSource, sweepDueDashboardSources } from './dashboard-refresh.js'

test('a source used only by archived projects releases its exact claim without fetching', async () => {
  let update: unknown
  const prisma = {
    dashboardDataSource: {
      findFirst: async () => ({ id: 'source', origin: 'https://example.test', path: '/data', transform: 'items',
        claimedAt: new Date(), currentAuthorityEpochId: 'epoch', refreshAttemptId: 'attempt',
        refreshMode: 'interval', intervalMinutes: 10 }),
      updateMany: async (args: unknown) => { update = args; return { count: 1 } },
    },
    dashboardWidget: { findMany: async () => [{ dashboard: { project: { archivedAt: new Date() } } }] },
  } as unknown as PrismaClient
  const outcome = await refreshDashboardDataSource({ prisma, fileService: {} as FileService,
    egressPolicy: { deniedOrigins: [] },
    resolveCredential: async () => { throw new Error('An archive must not resolve credentials') },
  }, { sourceId: 'source', authorityEpochId: 'epoch', attemptId: 'attempt' })
  assert.equal(outcome, 'skipped')
  assert.deepEqual((update as { where: unknown }).where, { id: 'source', refreshAttemptId: 'attempt',
    currentAuthorityEpochId: 'epoch', archivedAt: null })
  assert.equal((update as { data: { claimedAt: unknown } }).data.claimedAt, null)
  assert.ok((update as { data: { nextRunAt: Date } }).data.nextRunAt > new Date())
})

test('a queued refresh loses authorizer access before execution and never resolves its credential', async () => {
  let decrypted = false
  let update: unknown
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'member' }) },
    team: { count: async () => 0 },
    dashboardDataSource: {
      findFirst: async () => ({ id: 'source', organizationId: 'org', teamId: 'team', authorityUserId: 'author',
        origin: 'https://example.test', path: '/data', transform: 'value', credentialRef: 'secret_dashboard_fixture',
        consecutiveFailures: 0, refreshMode: 'interval' }),
      update: async (args: unknown) => { update = args },
    },
  } as unknown as PrismaClient
  const result = await refreshDashboardDataSource({
    prisma, fileService: {} as FileService, egressPolicy: { deniedOrigins: [] },
    resolveCredential: async () => { decrypted = true; throw new Error('credential must remain untouched') },
  }, { sourceId: 'source' })
  assert.equal(result, 'skipped')
  assert.equal(decrypted, false)
  assert.equal(update, undefined, 'a legacy queue cannot publish health for a new source epoch')
})

test('a quarantined source queued before migration is excluded at execution', async () => {
  let lookup: unknown
  const result = await refreshDashboardDataSource({
    prisma: { dashboardDataSource: {
      findFirst: async (args: unknown) => { lookup = args; return null },
    } } as unknown as PrismaClient,
    fileService: {} as FileService, egressPolicy: { deniedOrigins: [] },
    resolveCredential: async () => { throw new Error('quarantined source must not resolve credentials') },
  }, { sourceId: 'quarantined' })
  assert.equal(result, 'skipped')
  assert.deepEqual(lookup, { where: { id: 'quarantined', archivedAt: null, kind: 'http', teamId: { not: null } } })
})

test('scheduler claims only the unchanged epoch and publishes only successful compare-and-swap claims', async () => {
  let updates = 0
  const prisma = { dashboardDataSource: {
    findMany: async () => [{ id: 'first', claimedAt: null, currentAuthorityEpochId: 'epoch-a' },
      { id: 'second', claimedAt: null, currentAuthorityEpochId: 'epoch-b' }],
    updateMany: async (input: { where: { currentAuthorityEpochId: string }; data: { refreshAttemptId: string } }) => {
      assert.equal(input.where.currentAuthorityEpochId, updates === 0 ? 'epoch-a' : 'epoch-b')
      assert.ok(input.data.refreshAttemptId)
      return { count: ++updates === 1 ? 0 : 1 }
    },
  } } as unknown as PrismaClient
  const claims = await sweepDueDashboardSources(prisma, { limit: 2 })
  assert.equal(claims.length, 1)
  assert.equal(claims[0]?.sourceId, 'second')
  assert.equal(claims[0]?.authorityEpochId, 'epoch-b')
})

test('a database fault while reading the authority is thrown for the queue to retry, not settled as a refusal', async () => {
  let updated = false
  const fault = new Error('connection reset')
  const prisma = {
    dashboardDataSource: {
      findFirst: async () => ({ id: 'source', origin: 'https://example.test', path: '/data', transform: 'items',
        claimedAt: new Date(), currentAuthorityEpochId: 'epoch', refreshAttemptId: 'attempt',
        refreshMode: 'interval', intervalMinutes: 10, consecutiveFailures: 0 }),
      updateMany: async () => { updated = true; return { count: 1 } },
    },
    dashboardWidget: { findMany: async () => [] },
    dashboardSourceAuthorityEpoch: { findUnique: async () => { throw fault } },
  } as unknown as PrismaClient
  await assert.rejects(refreshDashboardDataSource({ prisma, fileService: {} as FileService,
    egressPolicy: { deniedOrigins: [] }, resolveCredential: async () => null,
  }, { sourceId: 'source', authorityEpochId: 'epoch', attemptId: 'attempt' }), fault)
  assert.equal(updated, false)
})
