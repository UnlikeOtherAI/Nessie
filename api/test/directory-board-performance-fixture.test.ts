import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { seed } from './disclosure-read-fixtures.js'
import { seedDirectoryBoardPerformance } from './directory-board-performance-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
type FailureStage = 'base user' | 'admin user' | 'independent project/team binding'

/** Every injected fault follows an awaited real write, outside a transaction. */
const failAfterWrite = (prisma: PrismaClient, stage: FailureStage, failure: Error) => {
  const organizationIds: string[] = []
  const userIds: string[] = []
  let userWrites = 0
  let teamBindings = 0
  const interrupted = prisma.$extends({ query: {
    organization: { async create({ args, query }) {
      assert.ok(args.data.id, 'the fixture owns its organization id before writing')
      organizationIds.push(args.data.id)
      return query(args)
    } },
    user: { async create({ args, query }) {
      assert.ok(args.data.id, 'the fixture owns each user id before writing')
      userIds.push(args.data.id)
      const result = await query(args)
      userWrites += 1
      if ((stage === 'base user' && userWrites === 1) || (stage === 'admin user' && userWrites === 3)) {
        assert.equal((await prisma.user.findUnique({ where: { id: args.data.id } }))?.id, args.data.id)
        throw failure
      }
      return result
    } },
    project: { async update({ args, query }) {
      const result = await query(args)
      if (typeof args.data.teamId === 'string') teamBindings += 1
      if (stage === 'independent project/team binding' && teamBindings === 2) {
        assert.equal((await prisma.project.findUnique({ where: { id: result.id } }))?.teamId, args.data.teamId)
        throw failure
      }
      return result
    } },
  } })
  return {
    // Query extensions omit event APIs from their type; all database methods
    // here are the real client. No delegate or query result is faked.
    prisma: interrupted as unknown as PrismaClient,
    organizationIds, userIds, teamBindings: () => teamBindings,
  }
}

databaseTest('fixture failures recover exact owned rows and normal cleanup is idempotent', async (t) => {
  const prisma = new PrismaClient()
  let foreign: Awaited<ReturnType<typeof seedDirectoryBoardPerformance>> | undefined
  let normal: Awaited<ReturnType<typeof seedDirectoryBoardPerformance>> | undefined
  t.after(async () => {
    try { await normal?.cleanup(); await foreign?.cleanup() } finally { await prisma.$disconnect() }
  })
  foreign = await seedDirectoryBoardPerformance(prisma, 10)
  const control = foreign
  const controlSnapshot = async () => ({
    organization: await prisma.organization.findUnique({ where: { id: control.organizationId }, select: { id: true } }),
    projects: await prisma.project.findMany({ where: { organizationId: control.organizationId },
      select: { id: true, teamId: true }, orderBy: { id: 'asc' } }),
    users: await prisma.user.findMany({ where: { id: { in: [control.insiderId, control.outsiderId, control.adminId] } },
      select: { id: true }, orderBy: { id: 'asc' } }),
    tasks: await prisma.task.findMany({ where: { organizationId: control.organizationId },
      select: { id: true }, orderBy: { id: 'asc' } }),
  })
  const expectedControl = await controlSnapshot()
  const assertAbsent = async (organizationIds: string[], userIds: string[]) => {
    assert.equal(await prisma.organization.count({ where: { id: { in: organizationIds } } }), 0)
    assert.equal(await prisma.project.count({ where: { organizationId: { in: organizationIds } } }), 0)
    assert.equal(await prisma.user.count({ where: { id: { in: userIds } } }), 0)
    assert.deepEqual(await controlSnapshot(), expectedControl,
      'foreign fixture rows and owning-team links must survive')
  }

  for (const stage of ['base user', 'admin user', 'independent project/team binding'] as const) {
    await t.test(`a failure after the committed ${stage} write cleans its partial setup`, async () => {
      const injected = new Error(`Injected failure after ${stage}`)
      const observed = failAfterWrite(prisma, stage, injected)
      await assert.rejects(stage === 'base user'
        ? seed(observed.prisma, randomUUID()) : seedDirectoryBoardPerformance(observed.prisma, 10),
      (error) => error === injected)
      assert.equal(observed.organizationIds.length, 1)
      assert.equal(observed.userIds.length, stage === 'base user' ? 1 : 3)
      if (stage === 'independent project/team binding') assert.equal(observed.teamBindings(), 2)
      await assertAbsent(observed.organizationIds, observed.userIds)
    })
  }

  normal = await seedDirectoryBoardPerformance(prisma, 10)
  const bindings = await prisma.project.findMany({
    where: { organizationId: normal.organizationId, teamId: { not: null } },
    select: { teamId: true } })
  assert.equal(new Set(bindings.map((project) => project.teamId)).size, 2)
  await normal.cleanup()
  await normal.cleanup()
  await assertAbsent([normal.organizationId], [normal.insiderId, normal.outsiderId, normal.adminId])
})
