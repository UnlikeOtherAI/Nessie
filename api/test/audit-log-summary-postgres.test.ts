import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { getAuditLogEntry, getAuditLogSummary, listAuditLogs } from '../src/services/audit.js'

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
const TEAM_A = id('00000020')
const TEAM_B = id('00000021')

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

    assert.deepEqual(await getAuditLogSummary(prisma, orgId, 'action', undefined, undefined, TEAM_A), {
      entries: [{ count: 3, key: 'agent.created' }, { count: 1, key: 'channel.deleted' }],
      groupBy: 'action',
    })
    assert.deepEqual((await getAuditLogSummary(prisma, orgId, 'actorId', undefined, undefined, TEAM_A)).entries, [
      { count: 3, key: ownerId },
      { count: 1, key: memberId },
    ])
    assert.deepEqual((await getAuditLogSummary(prisma, orgId, 'outcome', undefined, undefined, TEAM_A)).entries, [
      { count: 3, key: 'success' },
      { count: 1, key: 'denied' },
    ])

    const july = await getAuditLogSummary(
      prisma,
      orgId,
      'actorId',
      new Date('2026-06-15T00:00:00.000Z'),
      new Date('2026-07-15T00:00:00.000Z'),
      TEAM_A,
    )
    assert.deepEqual(july.entries, [{ count: 3, key: ownerId }])
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
})

/**
 * The team filter is mandatory: an owner standing in Team A reads Team A's
 * rows and the organisation's own control-plane rows (no team, project or
 * room), never Team B's (docs/standards/team-model.md).
 */
dbTest('audit reads hold the selected team and the organisation’s control plane only', async () => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await prisma.organization.create({ data: { id: orgId, name: `audit ${suite}` } })
    const project = await prisma.project.create({ data: { name: 'p', organizationId: orgId } })
    for (const teamId of [TEAM_A, TEAM_B]) {
      await prisma.team.create({ data: { id: teamId, name: teamId, projectId: project.id } })
    }
    await prisma.auditLog.createMany({ data: [
      { ...entry(orgId, ownerId, 'a.work', '2026-07-01T00:00:00.000Z'), teamId: TEAM_A },
      { ...entry(orgId, ownerId, 'b.work', '2026-07-01T00:00:00.000Z'), teamId: TEAM_B },
      entry(orgId, ownerId, 'org.settings', '2026-07-01T00:00:00.000Z'),
    ] })
    const summary = await getAuditLogSummary(prisma, orgId, 'action', undefined, undefined, TEAM_A)
    assert.deepEqual(summary.entries.map((row) => row.key).sort(), ['a.work', 'org.settings'])
    const listed = await listAuditLogs(prisma, { organizationId: orgId, selectedTeamId: TEAM_A })
    assert.deepEqual(listed.data.map((row: { action: string }) => row.action).sort(), ['a.work', 'org.settings'])
    const teamB = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: orgId, teamId: TEAM_B } })
    assert.equal(await getAuditLogEntry(prisma, teamB.id, orgId, TEAM_A), null, 'Team B’s row answers as missing')
  } finally {
    await prisma.auditLog.deleteMany({ where: { organizationId: orgId } })
    await prisma.team.deleteMany({ where: { id: { in: [TEAM_A, TEAM_B] } } })
    await cleanup(prisma)
    await prisma.$disconnect()
  }
})
