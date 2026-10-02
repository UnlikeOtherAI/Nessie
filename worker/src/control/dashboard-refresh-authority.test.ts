import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'
import { refreshDashboardDataSource } from './dashboard-refresh.js'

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
  const saved = update as { data: { claimedAt: unknown; nextRunAt: Date; lastErrorCode: string } }
  assert.equal(saved.data.claimedAt, null)
  assert.equal(saved.data.lastErrorCode, 'SOURCE_AUTHORITY_UNAVAILABLE')
  assert(saved.data.nextRunAt.getTime() > Date.now(), 'retry preserves recovery from transient identity outages')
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
