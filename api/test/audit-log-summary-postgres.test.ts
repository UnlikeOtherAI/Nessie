import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { getAuditLogSummary } from '../src/services/audit.js'

/**
 * `GET /api/v1/workflows/audit-log/summary` against a real database. Security's Who and What
 * filters list what it groups, and its query is raw SQL the in-memory
 * conformance store cannot run, so its success path is proven here: one
 * organisation's entries counted per key, busiest first, within the dates.
 * The organisation column is a uuid; compared with an untyped text parameter,
 * Postgres refuses the query and the route answered 500.
 */

const suite = 'a51d'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const otherOrgId = id('00000002')
const ownerId = id('00000010')
const memberId = id('00000011')

const dbTest = process.env.DATABASE_URL ? test : test.skip

const entry = (
  organizationId: string,
  actorId: string,
  action: string,
  createdAt: string,
  outcome: 'denied' | 'success' = 'success',
) => ({
  action,
  actorId,
  actorType: 'user' as const,
  createdAt: new Date(createdAt),
  organizationId,
  outcome,
  requestId: `req-summary-${suite}`,
  resourceType: 'agent',
})

const cleanup = async (prisma: PrismaClient) => {
  await prisma.auditLog.deleteMany({ where: { organizationId: { in: [orgId, otherOrgId] } } })
  await prisma.organization.deleteMany({ where: { id: { in: [orgId, otherOrgId] } } })
}

dbTest('the summary counts one organisation’s entries per key, busiest first, within the dates', async () => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await prisma.organization.createMany({
      data: [
        { id: orgId, name: `org-summary-${suite}` },
        { id: otherOrgId, name: `org-summary-other-${suite}` },
      ],
    })
    await prisma.auditLog.createMany({
      data: [
        entry(orgId, ownerId, 'agent.created', '2026-07-01T10:00:00.000Z'),
        entry(orgId, ownerId, 'agent.created', '2026-07-02T10:00:00.000Z'),
        entry(orgId, ownerId, 'channel.deleted', '2026-07-03T10:00:00.000Z', 'denied'),
        entry(orgId, memberId, 'agent.created', '2026-08-01T10:00:00.000Z'),
        // Another organisation's entry, which no count may include.
        entry(otherOrgId, ownerId, 'agent.created', '2026-07-01T10:00:00.000Z'),
      ],
    })

    assert.deepEqual(await getAuditLogSummary(prisma, orgId, 'action'), {
      entries: [{ count: 3, key: 'agent.created' }, { count: 1, key: 'channel.deleted' }],
      groupBy: 'action',
    })
    assert.deepEqual((await getAuditLogSummary(prisma, orgId, 'actorId')).entries, [
      { count: 3, key: ownerId },
      { count: 1, key: memberId },
    ])
    assert.deepEqual((await getAuditLogSummary(prisma, orgId, 'outcome')).entries, [
      { count: 3, key: 'success' },
      { count: 1, key: 'denied' },
    ])

    const july = await getAuditLogSummary(
      prisma,
      orgId,
      'actorId',
      new Date('2026-06-15T00:00:00.000Z'),
      new Date('2026-07-15T00:00:00.000Z'),
    )
    assert.deepEqual(july.entries, [{ count: 3, key: ownerId }])
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
})
