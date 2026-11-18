import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { MEMBER_SUPERVISION_SETTING_KEY } from '@nessie/schemas'
import { readMemberSupervision } from '@nessie/team-admin'

/**
 * Migration `20261118190000_member_supervision_since` against a real
 * database: an entry written before `since` existed is given the time of that
 * team's latest `member.supervision.marked` audit row for the person, or the
 * settings row's last write when there is none; an entry that has one keeps
 * it; running it again changes nothing. The shared database belongs to every
 * suite, so the file's own statement is run narrowed to this seed's
 * organisation by one appended clause (docs/standards/testing.md → "Never
 * write a global mutation").
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const MIGRATION = new URL('../prisma/migrations/20261118190000_member_supervision_since/migration.sql', import.meta.url)

databaseTest('existing supervision entries get the time their team marked the person', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `since-${suffix}` } })
  const teams = await Promise.all(['audited', 'unaudited', 'dated'].map(async (name) => {
    const project = await prisma.project.create({ data: { name: `${name}-${suffix}`, organizationId: organization.id } })
    return (await prisma.team.create({ data: { name: `${name}-${suffix}`, projectId: project.id } })).id
  }))
  const [audited, unaudited, dated] = teams as [string, string, string]
  const child = await prisma.user.create({ data: { displayName: 'child', email: `child-${suffix}@example.test` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: child.id } })
    await prisma.$disconnect()
  })
  const at = (date: number, hour: number) => new Date(Date.UTC(2026, 10, date, hour))
  // The audited team marked the child twice (a later change of age band is audited the same way).
  for (const createdAt of [at(3, 9), at(5, 9)]) {
    await prisma.auditLog.create({ data: { organizationId: organization.id, teamId: audited, actorType: 'user',
      actorId: child.id, action: 'member.supervision.marked', resourceType: 'member_supervision', resourceId: child.id,
      outcome: 'success', requestId: `since-${suffix}`, createdAt } })
  }
  // An unmarking is not a mark, so the unaudited team falls back to the row's own time.
  await prisma.auditLog.create({ data: { organizationId: organization.id, teamId: unaudited, actorType: 'user',
    actorId: child.id, action: 'member.supervision.unmarked', resourceType: 'member_supervision',
    resourceId: child.id, outcome: 'success', requestId: `since-${suffix}`, createdAt: at(9, 9) } })
  const keptSince = at(1, 7).toISOString()
  const rowWritten = at(6, 12)
  await prisma.scopedSetting.create({ data: {
    organizationId: organization.id, scope: 'user', userId: child.id, key: MEMBER_SUPERVISION_SETTING_KEY,
    value: { [audited]: { ageBand: '8-9' }, [unaudited]: { ageBand: null }, [dated]: { ageBand: null, since: keptSince } },
    updatedAt: rowWritten, updatedByUserId: child.id,
  } })

  const statement = readFileSync(MIGRATION, 'utf8').trim().replace(/;\s*$/, '')
  assert.ok(statement.endsWith(')'), 'the migration ends with its WHERE clause')
  const migrate = () => prisma.$executeRaw(Prisma.sql([
    `${statement}\n  AND setting."organization_id" = `, '::uuid',
  ], organization.id))
  assert.equal(await migrate(), 1)
  const sinceIn = async (teamId: string) =>
    (await readMemberSupervision(prisma, { organizationId: organization.id, teamId, userId: child.id }))?.since
  assert.equal(await sinceIn(audited), at(5, 9).toISOString())
  assert.equal(await sinceIn(unaudited), rowWritten.toISOString())
  assert.equal(await sinceIn(dated), keptSince)
  const ageBand = (await readMemberSupervision(prisma, { organizationId: organization.id, teamId: audited,
    userId: child.id }))?.ageBand
  assert.equal(ageBand, '8-9')
  assert.equal(await migrate(), 0, 'running it again changes nothing')
})
