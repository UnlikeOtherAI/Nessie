import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { listTaskSetsForActor, listTaskSetItemsForActor } from '../src/task-set-read.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('task-set candidate paging continues across withheld rows and status pages omit an unfiltered progress total', async t => {
  for (const key of ['UOA_DOMAIN', 'UOA_CONFIG_URL']) {
    const previous = process.env[key]
    delete process.env[key]
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous })
  }
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID(), projectId = randomUUID(), teamId = randomUUID()
  const setIds = Array.from({ length: 12 }, () => randomUUID()).sort().reverse()
  const createdAt = new Date('2026-10-16T10:00:00Z')
  const own = { classified: true, basisScopes: [{ scopeType: 'user', scopeId: userId }], disclosureSources: [] }
  const withheld = { ...own, basisScopes: [{ scopeType: 'user', scopeId: randomUUID() }] }
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    actionContext: { requestId: randomUUID() },
    tenant: { organizationId: parseOrganizationId(organizationId), teamId: parseTeamId(teamId) } }
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Task-set page fixture' } })
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'Local reader' } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Task-set fixture' } })
    await prisma.team.create({ data: { id: teamId, projectId, name: 'Fixture team' } })
    await prisma.taskSet.createMany({ data: setIds.map((id, index) => ({ id, organizationId, ownerUserId: userId,
      executionAgentId: randomUUID(), executionThreadId: randomUUID(), name: index < 10 ? 'Withheld title' : 'Visible task set',
      objective: 'Fixture', instructions: '', processor: { provider: 'fixture', model: 'fixture' }, capacityKey: id,
      output: { kind: 'journal' }, launchOrigin: {}, disclosure: index < 10 ? withheld : own,
      createdAt, totalItems: 137 })) })
    const first = await listTaskSetsForActor(prisma, actor, { limit: 10 })
    assert.deepEqual(first.data, [])
    assert.equal(first.meta.total, undefined)
    assert.equal(first.meta.hasMore, true)
    assert.ok(first.meta.nextCursor)
    assert.ok(!JSON.stringify(first).includes('Withheld title'))
    const second = await listTaskSetsForActor(prisma, actor, { limit: 10, cursor: first.meta.nextCursor! })
    assert.deepEqual(second.data.map(row => row.id), setIds.slice(10))
    const previous = await listTaskSetsForActor(prisma, actor, {
      limit: 10, cursor: second.meta.prevCursor!, direction: 'backward',
    })
    assert.deepEqual(previous.data, [])
    assert.equal(previous.meta.hasMore, true)
    assert.equal(previous.meta.prevCursor, null)
    const setId = setIds[10]!
    await prisma.taskSetItem.createMany({ data: Array.from({ length: 137 }, (_, index) => ({
      taskSetId: setId, sequence: index + 1, clientKey: String(index), prompt: 'Fixture', input: {},
      disclosure: own, status: index % 2 ? 'pending' : 'completed', createdAt,
    })) })
    const reached: number[] = []
    let cursor: string | undefined
    do {
      const page = await listTaskSetItemsForActor(prisma, actor, setId, { status: 'completed', limit: 25, cursor })
      assert.equal(page.meta.total, undefined)
      assert.ok(page.data.every(row => row.status === 'completed'))
      reached.push(...page.data.map(row => row.sequence))
      cursor = page.meta.nextCursor ?? undefined
    } while (cursor)
    assert.deepEqual(reached, Array.from({ length: 69 }, (_, index) => index * 2 + 1))
    const items = await listTaskSetItemsForActor(prisma, actor, setId, { status: 'completed', limit: 25 })
    const more = await listTaskSetItemsForActor(prisma, actor, setId, {
      status: 'completed', limit: 25, cursor: items.meta.nextCursor!,
    })
    const back = await listTaskSetItemsForActor(prisma, actor, setId, {
      status: 'completed', limit: 25, cursor: more.meta.prevCursor!, direction: 'backward',
    })
    assert.deepEqual(back.data.map(row => row.id), items.data.map(row => row.id))
    assert.equal((await listTaskSetItemsForActor(prisma, actor, setId)).meta.total, 137)
  } finally {
    await prisma.taskSet.deleteMany({ where: { organizationId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
