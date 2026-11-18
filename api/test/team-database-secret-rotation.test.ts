import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import { openSecret, sealSecret, type EncryptionKeyRing } from '@nessie/runtime'
import {
  createTeamDataConnections,
  dropTeamDatabase,
  ensureTeamDatabase,
  TEAM_DATABASE_ROLE_SECRET_PURPOSE,
} from '@nessie/team-data'

import {
  AtRestSecretRotationError,
  rotateDurableAtRestSecrets,
  type AtRestSecretRotationResult,
} from '../src/services/at-rest-secret-rotation.js'
import { rotateTeamDatabaseSecrets } from '../src/services/team-database-secret-rotation.js'

import { basePrisma, emptyFindMany, ring } from './at-rest-secret-fixture.js'

// Retiring an encryption root must never cut a team off from its database:
// the role password in `TeamDatabase.roleSecret` is re-sealed with every
// other durable secret.

type Row = { id: string; roleSecret: string }
type FindArgs = { where: { roleSecret: { not: string }; id?: { gt: string } }; take: number }
type UpdateArgs = { where: { id: string; roleSecret: string }; data: { roleSecret: string } }

const priorRing = { ...ring, keys: { '2026-06': 'prior-team-database-root', ...ring.keys } }
const sealedUnderPrior = (password: string): string =>
  sealSecret({ ...priorRing, activeVersion: '2026-06' }, password, TEAM_DATABASE_ROLE_SECRET_PURPOSE)

const findRows = (rows: Row[]) => async (args: FindArgs) => {
  assert.deepEqual(args.where.roleSecret, { not: '' })
  return rows.filter((row) => row.roleSecret !== '' && row.id > (args.where.id?.gt ?? ''))
    .slice(0, args.take).map((row) => ({ ...row }))
}

test('the full rotation re-seals team database passwords and lets a fresh password win', async () => {
  const rows: Row[] = [
    { id: 'a', roleSecret: sealedUnderPrior('password-a') },
    // A database still being created has no password yet.
    { id: 'b', roleSecret: '' },
    { id: 'c', roleSecret: sealedUnderPrior('password-c') },
  ]
  const prisma = basePrisma({ findMany: emptyFindMany }, { teamDatabase: {
    findMany: findRows(rows),
    updateMany: async (args: UpdateArgs) => {
      const row = rows.find((item) => item.id === args.where.id)!
      assert.deepEqual(Object.keys(args.data), ['roleSecret'])
      // The database behind `c` is adopted while the pass runs and seals a new password.
      if (row.id === 'c') row.roleSecret = sealSecret(ring, 'password-c-new', TEAM_DATABASE_ROLE_SECRET_PURPOSE)
      if (row.roleSecret !== args.where.roleSecret) return { count: 0 }
      row.roleSecret = args.data.roleSecret
      return { count: 1 }
    },
  } })
  const result = await rotateDurableAtRestSecrets(prisma as never, priorRing, { batchSize: 1 })
  assert.deepEqual(result.team_databases, { conflicts: 1, rotated: 1 })
  // `ring` no longer holds the prior root: what opens under it was re-sealed.
  assert.equal(openSecret(ring, rows[0]!.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE), 'password-a')
  assert.equal(rows[1]!.roleSecret, '')
  assert.equal(openSecret(ring, rows[2]!.roleSecret, TEAM_DATABASE_ROLE_SECRET_PURPOSE), 'password-c-new')
})

test('a password sealed for another purpose stops the rotation before any write', async () => {
  let writes = 0
  const rows: Row[] = [{ id: 'a', roleSecret: sealSecret(ring, 'password-a', 'some.other.purpose') }]
  const prisma = basePrisma({ findMany: emptyFindMany }, { teamDatabase: {
    findMany: findRows(rows),
    updateMany: async () => { writes += 1; return { count: 1 } },
  } })
  await assert.rejects(rotateDurableAtRestSecrets(prisma as never, ring),
    (error: unknown) => error instanceof AtRestSecretRotationError && error.message.includes('team_databases'))
  assert.equal(writes, 0)
})

const databaseUrl = process.env.DATABASE_URL
const dbTest = databaseUrl ? test : test.skip

dbTest('after a rotation the old root is retired and the team database still opens', async (t) => {
  const prior: EncryptionKeyRing = { activeVersion: '2026-06', keys: { '2026-06': 'team-database-prior-root' } }
  const both: EncryptionKeyRing = {
    activeVersion: '2026-09', keys: { ...prior.keys, '2026-09': 'team-database-active-root' },
  }
  const retired: EncryptionKeyRing = { activeVersion: '2026-09', keys: { '2026-09': 'team-database-active-root' } }

  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Team data rotation ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Tables' } })
  const team = await prisma.team.create({ data: { name: 'Tables', projectId: project.id } })
  const config = {
    database: { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG,
  }
  const open = (encryptionKeyRing: EncryptionKeyRing) =>
    createTeamDataConnections({ config, prisma, encryptionKeyRing })
  const selectOne = (connections: ReturnType<typeof open>) =>
    connections.withTeamDatabase(team.id, 'read', async ({ client }) =>
      (await client.query<{ one: number }>('SELECT 1 AS one')).rows[0]!.one)

  const before = open(prior)
  t.after(async () => {
    await before.close()
    await dropTeamDatabase(before, team.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  await ensureTeamDatabase(before, team.id)
  assert.equal(await selectOne(before), 1)
  const sealedBefore = (await prisma.teamDatabase.findUniqueOrThrow({ where: { teamId: team.id } })).roleSecret

  // Before the rotation, a process holding only the new root cannot open the database.
  const tooEarly = open(retired)
  await assert.rejects(selectOne(tooEarly))
  await tooEarly.close()

  const result: AtRestSecretRotationResult = {}
  await rotateTeamDatabaseSecrets(prisma, both, result, { batchSize: 10, teamIds: [team.id] })
  assert.deepEqual(result.team_databases, { conflicts: 0, rotated: 1 })
  const sealedAfter = (await prisma.teamDatabase.findUniqueOrThrow({ where: { teamId: team.id } })).roleSecret
  assert.notEqual(sealedAfter, sealedBefore)
  assert.throws(() => openSecret(prior, sealedAfter, TEAM_DATABASE_ROLE_SECRET_PURPOSE))

  // The prior root is retired: only the new one is left, and the team's database opens.
  const after = open(retired)
  assert.equal(await selectOne(after), 1)
  await after.close()

  // A second pass finds everything under the active version and still converges.
  const again: AtRestSecretRotationResult = {}
  await rotateTeamDatabaseSecrets(prisma, retired, again, { batchSize: 10, teamIds: [team.id] })
  assert.deepEqual(again.team_databases, { conflicts: 0, rotated: 1 })
  const reopened = open(retired)
  assert.equal(await selectOne(reopened), 1)
  await reopened.close()
})
