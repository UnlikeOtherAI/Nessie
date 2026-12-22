import assert from 'node:assert/strict'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import { ProjectAbbreviationTakenError, updateProjectFields } from '../src/index.js'
import { seedTaskActivity } from './task-activity-db-fixture.js'

/**
 * Project abbreviations (docs/standards/ticket-numbers-and-dependencies.md →
 * "Abbreviations"): one for every project, unique among a team's live ones.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
  })
  const project = (name: string, data: Partial<Prisma.ProjectUncheckedCreateInput> = {}, client = prisma) =>
    client.project.create({
      data: { organizationId: s.organizationId, teamId: s.teamId, name, ...data },
      select: { id: true, abbreviation: true },
    })
  const abbreviationOf = async (id: string) =>
    (await prisma.project.findUniqueOrThrow({ where: { id }, select: { abbreviation: true } })).abbreviation
  return { prisma, s, project, abbreviationOf }
}

runDatabaseTest('a name suggests its initials or its first letters', async (t) => {
  const { prisma } = await setup(t)
  const expected: Array<[string, string]> = [
    ['Website relaunch', 'WR'], ['Nessie', 'NES'], ['One two three four five', 'OTTF'], ['Účetní systém', 'US'],
    ['2027 Budget', 'BUD'], ['Q', 'PRJ'], ['客户', 'PRJ'], ['  ', 'PRJ'],
  ]
  for (const [name, abbreviation] of expected) {
    const [row] = await prisma.$queryRaw<{ base: string }[]>(
      Prisma.sql`SELECT public.project_abbreviation_base(${name}) AS base`)
    assert.equal(row!.base, abbreviation, name)
  }
})

runDatabaseTest('projects made at once with one name each get their own', async (t) => {
  const { project } = await setup(t)
  const clients = [new PrismaClient(), new PrismaClient(), new PrismaClient()]
  t.after(async () => { await Promise.all(clients.map((client) => client.$disconnect())) })
  const made = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    project('Website relaunch', {}, clients[index % clients.length])))
  assert.deepEqual(made.map((row) => row.abbreviation).sort(), ['WR', 'WR2', 'WR3', 'WR4', 'WR5', 'WR6'])
})

runDatabaseTest('a chosen one is normalised, and one in use is refused', async (t) => {
  const { prisma, s, project, abbreviationOf } = await setup(t)
  assert.equal((await project('Accounts', { abbreviation: ' erp ' })).abbreviation, 'ERP')
  await assert.rejects(updateProjectFields(prisma, s.projectId, { abbreviation: 'ERP' }), (error: unknown) =>
    error instanceof ProjectAbbreviationTakenError && error.abbreviation === 'ERP')
  assert.notEqual(await abbreviationOf(s.projectId), 'ERP')
  await assert.rejects(project('Bad', { abbreviation: '9X' }), /projects_abbreviation_format/)
  // Its own again is no conflict.
  await updateProjectFields(prisma, s.projectId, { abbreviation: 'FIN' })
  await updateProjectFields(prisma, s.projectId, { abbreviation: 'FIN', name: 'Finance' })
  assert.equal(await abbreviationOf(s.projectId), 'FIN', 'a new name keeps the abbreviation')
})

runDatabaseTest('a deleted project gives its abbreviation up, and gets a free one if it comes back', async (t) => {
  const { prisma, project, abbreviationOf } = await setup(t)
  const first = await project('Old', { abbreviation: 'ERP' })
  await prisma.project.update({ where: { id: first.id }, data: { deletedAt: new Date() } })
  const second = await project('New', { abbreviation: 'ERP' })
  assert.equal(second.abbreviation, 'ERP')
  await prisma.project.update({ where: { id: first.id }, data: { deletedAt: null } })
  assert.equal(await abbreviationOf(first.id), 'ERP2')
  assert.equal(await abbreviationOf(second.id), 'ERP')
})

runDatabaseTest('teams do not share abbreviations', async (t) => {
  const { prisma, s, project } = await setup(t)
  const home = await prisma.project.create({ data: { organizationId: s.organizationId, name: 'Second home' } })
  const team = await prisma.team.create({ data: { name: 'Second', projectId: home.id } })
  await project('Mine', { abbreviation: 'ERP' })
  assert.equal((await project('Theirs', { abbreviation: 'ERP', teamId: team.id })).abbreviation, 'ERP')
})
