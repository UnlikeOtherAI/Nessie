import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { ScopedSettingError, writeScopedSetting } from '@nessie/runtime'
import { TEAM_INTERFACE_SETTING_KEY } from '@nessie/schemas'

import {
  readTeamInterface,
  readTeamInterfaces,
  readUoaTeamInterfaces,
  TeamInterfaceTeamNotFoundError,
  writeTeamInterface,
} from '../src/index.js'

/**
 * A team's interface against the real table: no row is `work`, the write
 * stores one team-scope row that the read returns, and the generic cascade
 * writer refuses the key. Cleanup is scoped to this suite's own rows.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = { organizationId: string; projectId: string; teamIds: string[]; userId: string; uoaOrgId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const uoaOrgId = `uoa-org-${suffix}`
  const user = await prisma.user.create({
    data: { displayName: 'Interface owner', email: `team-interface-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `team-interface-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `team-interface-${suffix}`, organizationId: organization.id },
  })
  const teams = await Promise.all(['a', 'b'].map((label) => prisma.team.create({
    data: {
      name: `team-interface-${label}-${suffix}`,
      projectId: project.id,
      externalOrgId: uoaOrgId,
      externalTeamId: `uoa-team-${label}-${suffix}`,
    },
  })))
  return {
    organizationId: organization.id,
    projectId: project.id,
    teamIds: teams.map((team) => team.id),
    userId: user.id,
    uoaOrgId,
  }
}

const withDb = async (run: (prisma: PrismaClient, seeded: Seed) => Promise<void>) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await run(prisma, seeded)
  } finally {
    await prisma.scopedSetting.deleteMany({ where: { organizationId: seeded.organizationId } })
    await prisma.team.deleteMany({ where: { id: { in: seeded.teamIds } } })
    await prisma.project.deleteMany({ where: { id: seeded.projectId } })
    await prisma.organizationMember.deleteMany({ where: { userId: seeded.userId } })
    await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
    await prisma.user.deleteMany({ where: { id: seeded.userId } })
    await prisma.$disconnect()
  }
}

runDatabaseTest('a team with nothing stored uses the work interface', async () => {
  await withDb(async (prisma, { teamIds }) => {
    const [teamId] = teamIds as [string]
    assert.equal(await readTeamInterface(prisma, teamId), 'work')
    assert.equal(await readTeamInterface(prisma, randomUUID()), 'work')
    assert.deepEqual([...(await readTeamInterfaces(prisma, [])).entries()], [])
  })
})

runDatabaseTest('the write stores one team-scope row and the reads return it', async () => {
  await withDb(async (prisma, seeded) => {
    const [familyTeam, workTeam] = seeded.teamIds as [string, string]
    assert.equal(await writeTeamInterface(prisma, {
      interface: 'family', teamId: familyTeam, updatedByUserId: seeded.userId,
    }), 'family')

    assert.equal(await readTeamInterface(prisma, familyTeam), 'family')
    const both = await readTeamInterfaces(prisma, [familyTeam, workTeam, familyTeam])
    assert.deepEqual(Object.fromEntries(both), { [familyTeam]: 'family', [workTeam]: 'work' })

    const rows = await prisma.scopedSetting.findMany({
      where: { key: TEAM_INTERFACE_SETTING_KEY, organizationId: seeded.organizationId },
    })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.scope, 'team')
    assert.equal(rows[0]?.teamId, familyTeam)
    assert.equal(rows[0]?.value, 'family')
    assert.equal(rows[0]?.locked, false)

    const suffix = seeded.uoaOrgId.slice('uoa-org-'.length)
    const interfaceOf = await readUoaTeamInterfaces(prisma, [
      { organizationId: seeded.uoaOrgId, teamId: `uoa-team-a-${suffix}` },
      { organizationId: seeded.uoaOrgId, teamId: `uoa-team-b-${suffix}` },
    ])
    assert.equal(interfaceOf({ organizationId: seeded.uoaOrgId, teamId: `uoa-team-a-${suffix}` }), 'family')
    assert.equal(interfaceOf({ organizationId: seeded.uoaOrgId, teamId: `uoa-team-b-${suffix}` }), 'work')
    // Both UOA ids must match: the same team id under another organisation is not this team.
    assert.equal(interfaceOf({ organizationId: 'another-org', teamId: `uoa-team-a-${suffix}` }), 'work')
  })
})

runDatabaseTest('writing again replaces the value, inside a transaction too', async () => {
  await withDb(async (prisma, seeded) => {
    const [teamId] = seeded.teamIds as [string]
    await writeTeamInterface(prisma, { interface: 'family', teamId, updatedByUserId: seeded.userId })
    await prisma.$transaction((tx) => writeTeamInterface(tx, {
      interface: 'work', teamId, updatedByUserId: seeded.userId,
    }))
    assert.equal(await readTeamInterface(prisma, teamId), 'work')
    assert.equal(await prisma.scopedSetting.count({
      where: { key: TEAM_INTERFACE_SETTING_KEY, teamId },
    }), 1)
  })
})

runDatabaseTest('an unknown team, an unknown value and the generic writer are refused', async () => {
  await withDb(async (prisma, seeded) => {
    const [teamId] = seeded.teamIds as [string]
    await assert.rejects(writeTeamInterface(prisma, {
      interface: 'family', teamId: randomUUID(), updatedByUserId: seeded.userId,
    }), TeamInterfaceTeamNotFoundError)
    await assert.rejects(writeTeamInterface(prisma, {
      interface: 'school' as never, teamId, updatedByUserId: seeded.userId,
    }))
    for (const scope of ['organization', 'team'] as const) {
      await assert.rejects(writeScopedSetting(prisma, {
        key: TEAM_INTERFACE_SETTING_KEY,
        locked: false,
        organizationId: seeded.organizationId,
        scope,
        teamId: scope === 'team' ? teamId : null,
        updatedByUserId: seeded.userId,
        value: 'family',
      }), (error: unknown) => error instanceof ScopedSettingError && error.code === 'RESERVED_SETTING')
    }
    assert.equal(await prisma.scopedSetting.count({
      where: { key: TEAM_INTERFACE_SETTING_KEY, organizationId: seeded.organizationId },
    }), 0)
  })
})
