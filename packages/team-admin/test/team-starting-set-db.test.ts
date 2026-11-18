import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  applyTeamInterface,
  createTeamEnvironmentInTransaction,
  readTeamInterface,
  readTeamStartingSet,
} from '../src/index.js'

/**
 * A team's starting set against the real tables: a family gets its chat, two
 * lists, the parents' project and the notes space once; a second run, or a run
 * over a team that has part of the set, adds only what is missing; a run that
 * is interrupted leaves nothing; a work team gets nothing beyond what every
 * team is created with. Cleanup is scoped to this suite's own organisation.
 */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = { organizationId: string; teamId: string; projectId: string; userId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Family creator', email: `starting-set-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `starting-set-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, role: 'owner', userId: user.id },
  })
  const environment = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
    externalOrgId: `uoa-org-${suffix}`, externalTeamId: `uoa-team-${suffix}`,
    name: null, organizationId: organization.id,
  }))
  return { organizationId: organization.id, projectId: environment.projectId, teamId: environment.teamId, userId: user.id }
}

const cleanUp = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  const where = { organizationId: seeded.organizationId }
  await prisma.scopedSetting.deleteMany({ where })
  await prisma.knowledgeSpace.deleteMany({ where })
  await prisma.channel.deleteMany({ where })
  await prisma.board.deleteMany({ where })
  await prisma.project.updateMany({ where, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { id: seeded.teamId } })
  await prisma.project.deleteMany({ where })
  await prisma.organizationMember.deleteMany({ where })
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

const withDb = async (run: (prisma: PrismaClient, seeded: Seed) => Promise<void>) => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    await run(prisma, seeded)
  } finally {
    await cleanUp(prisma, seeded)
    await prisma.$disconnect()
  }
}

const becomeFamily = (prisma: PrismaClient, seeded: Seed, language = 'en-GB') =>
  prisma.$transaction((tx) => applyTeamInterface(tx, {
    teamId: seeded.teamId, teamInterface: 'family', updatedByUserId: seeded.userId,
    language, familyName: 'The Carters',
  }))

const counts = async (prisma: PrismaClient, seeded: Seed) => ({
  boards: await prisma.board.count({ where: { projectId: seeded.projectId } }),
  channels: await prisma.channel.count({ where: { teamId: seeded.teamId } }),
  projects: await prisma.project.count({ where: { teamId: seeded.teamId } }),
  spaces: await prisma.knowledgeSpace.count({ where: { organizationId: seeded.organizationId } }),
})

runDatabaseTest('a family starts with its chat, two lists, the parents\' project and the notes', async () => {
  await withDb(async (prisma, seeded) => {
    await becomeFamily(prisma, seeded)
    assert.equal(await readTeamInterface(prisma, seeded.teamId), 'family')
    const set = await readTeamStartingSet(prisma, seeded.teamId)
    assert.ok(set?.mainChatId && set.toDoBoardId && set.shoppingBoardId && set.adminProjectId && set.notesSpaceId)

    const chat = await prisma.channel.findUniqueOrThrow({ where: { id: set.mainChatId } })
    assert.equal(chat.topic, 'The Carters')
    assert.equal(chat.slug, 'general')

    const board = (id: string) => prisma.board.findUniqueOrThrow({
      where: { id }, include: { columns: { orderBy: { position: 'asc' } } },
    })
    const toDo = await board(set.toDoBoardId)
    assert.equal(toDo.isDefault, true)
    assert.equal(toDo.name, 'To do')
    assert.deepEqual(toDo.columns.map((column) => [column.name, column.category]), [['To do', 'todo'], ['Done', 'done']])
    const shopping = await board(set.shoppingBoardId)
    assert.equal(shopping.name, 'Shopping')
    assert.deepEqual(shopping.columns.map((column) => [column.name, column.category]), [['To get', 'todo'], ['Got', 'done']])
    assert.ok(await prisma.taskType.count({ where: { boardId: shopping.id } }) > 0)

    const parents = await prisma.project.findUniqueOrThrow({
      where: { id: set.adminProjectId }, include: { members: true, channels: true },
    })
    assert.equal(parents.name, 'Parents')
    assert.equal(parents.visibility, 'protected')
    assert.deepEqual(parents.members.map((member) => member.userId), [seeded.userId])
    assert.equal(parents.channels.length, 0)

    const notes = await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: set.notesSpaceId } })
    assert.equal(notes.name, 'Family notes')
    assert.equal(notes.projectId, seeded.projectId)
  })
})

runDatabaseTest('the set is made once: a second run adds nothing', async () => {
  await withDb(async (prisma, seeded) => {
    await becomeFamily(prisma, seeded)
    const first = await counts(prisma, seeded)
    const before = await readTeamStartingSet(prisma, seeded.teamId)
    await becomeFamily(prisma, seeded)
    assert.deepEqual(await counts(prisma, seeded), first)
    assert.deepEqual(await readTeamStartingSet(prisma, seeded.teamId), before)
  })
})

runDatabaseTest('an interrupted first attempt leaves nothing, and the next one completes', async () => {
  await withDb(async (prisma, seeded) => {
    const untouched = await counts(prisma, seeded)
    await assert.rejects(prisma.$transaction(async (tx) => {
      await applyTeamInterface(tx, {
        teamId: seeded.teamId, teamInterface: 'family', updatedByUserId: seeded.userId, familyName: 'The Carters',
      })
      throw new Error('interrupted')
    }), /interrupted/)
    assert.equal(await readTeamInterface(prisma, seeded.teamId), 'work')
    assert.deepEqual(await counts(prisma, seeded), untouched)

    await becomeFamily(prisma, seeded)
    const set = await readTeamStartingSet(prisma, seeded.teamId)
    assert.ok(set?.shoppingBoardId && set.adminProjectId && set.notesSpaceId)
  })
})

runDatabaseTest('a team with part of the set gets only what is missing, and keeps what the family changed', async () => {
  await withDb(async (prisma, seeded) => {
    await becomeFamily(prisma, seeded)
    const set = (await readTeamStartingSet(prisma, seeded.teamId))!
    // The family renamed two things and lost two others.
    await prisma.channel.update({ where: { id: set.mainChatId! }, data: { topic: 'Carters HQ' } })
    await prisma.board.update({ where: { id: set.toDoBoardId! }, data: { name: 'Jobs' } })
    await prisma.board.delete({ where: { id: set.shoppingBoardId! } })
    await prisma.knowledgeSpace.update({ where: { id: set.notesSpaceId! }, data: { deletedAt: new Date() } })

    await becomeFamily(prisma, seeded)
    const after = (await readTeamStartingSet(prisma, seeded.teamId))!
    assert.equal((await prisma.channel.findUniqueOrThrow({ where: { id: after.mainChatId! } })).topic, 'Carters HQ')
    assert.equal(after.toDoBoardId, set.toDoBoardId)
    assert.equal((await prisma.board.findUniqueOrThrow({ where: { id: after.toDoBoardId! } })).name, 'Jobs')
    assert.ok(after.shoppingBoardId && after.shoppingBoardId !== set.shoppingBoardId)
    assert.ok(after.notesSpaceId && after.notesSpaceId !== set.notesSpaceId)
    assert.equal(after.adminProjectId, set.adminProjectId)
  })
})

runDatabaseTest('a work team gets exactly what every team is created with', async () => {
  await withDb(async (prisma, seeded) => {
    const before = await counts(prisma, seeded)
    await prisma.$transaction((tx) => applyTeamInterface(tx, {
      teamId: seeded.teamId, teamInterface: 'work', updatedByUserId: seeded.userId, familyName: 'The Carters',
    }))
    assert.deepEqual(await counts(prisma, seeded), before)
    const set = (await readTeamStartingSet(prisma, seeded.teamId))!
    assert.equal(set.shoppingBoardId, null)
    assert.equal(set.adminProjectId, null)
    assert.equal(set.notesSpaceId, null)
    const general = await prisma.channel.findUniqueOrThrow({ where: { id: set.mainChatId! } })
    assert.equal(general.topic, null)
    const main = await prisma.board.findUniqueOrThrow({ where: { id: set.toDoBoardId! }, include: { columns: true } })
    assert.equal(main.systemNameKey, 'main')
    assert.equal(main.columns.length, 4)
  })
})

runDatabaseTest('the names are written in the creator\'s language', async () => {
  await withDb(async (prisma, seeded) => {
    await becomeFamily(prisma, seeded, 'cs')
    const set = (await readTeamStartingSet(prisma, seeded.teamId))!
    const names = await prisma.board.findMany({
      where: { projectId: seeded.projectId }, orderBy: { position: 'asc' }, include: { columns: { orderBy: { position: 'asc' } } },
    })
    assert.deepEqual(names.map((board) => [board.name, board.columns.map((column) => column.name)]), [
      ['Úkoly', ['Udělat', 'Hotovo']],
      ['Nákup', ['Koupit', 'Koupeno']],
    ])
    assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: set.adminProjectId! } })).name, 'Rodiče')
    assert.equal((await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: set.notesSpaceId! } })).name, 'Rodinné poznámky')
  })
})
