import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getTaskEvals, mapProjectTask, projectTaskInclude, writeTaskEvals, type TaskActor } from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('ticket evals add, tick, edit, reorder and remove through one writer, inside the ticket’s reach', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userIds = [randomUUID(), randomUUID()]
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `evals-${organizationId}` } })
    await prisma.user.createMany({ data: userIds.map((id) => ({ id, displayName: 'Eval tester', email: `${id}@example.test` })) })
    await prisma.organizationMember.createMany({ data: userIds.map((userId) => ({ userId, organizationId, role: 'member' })) })
    const project = await prisma.project.create({ data: { organizationId, name: 'Eval project', visibility: 'protected' } })
    const team = await prisma.team.create({ data: { name: 'Eval team', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: userIds[0]!, role: 'member' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Release' } })
    const actor: TaskActor = { organizationId, teamId: team.id, userId: userIds[0]!, isOrganizationAdmin: false,
      origin: { kind: 'session' } }
    const stranger: TaskActor = { ...actor, userId: userIds[1]! }
    const wrongTeam: TaskActor = { ...actor, teamId: randomUUID(), isOrganizationAdmin: true }
    const write = async (change: Parameters<typeof writeTaskEvals>[2]['change']) => {
      const value = await writeTaskEvals(prisma, actor, { taskId: task.id, change })
      assert.ok(!('error' in value), JSON.stringify(value))
      return value.evals
    }
    const progressOnRecord = async () => mapProjectTask(await prisma.task.findUniqueOrThrow({
      where: { id: task.id }, include: projectTaskInclude })).evalProgress

    // Outside the ticket's project or team there is nothing to read or write.
    assert.deepEqual(await getTaskEvals(prisma, stranger, task.id), { error: 'NOT_FOUND' })
    assert.deepEqual(await writeTaskEvals(prisma, wrongTeam, {
      taskId: task.id, change: { action: 'add', title: 'Hidden' },
    }), { error: 'NOT_FOUND' })
    assert.equal(await progressOnRecord(), null)

    const doc = { label: 'Spec', url: '/knowledge-base/spaces/space-1/items/page-1' }
    let evals = await write({ action: 'add', title: 'Exports open in Excel', links: [doc] })
    evals = await write({ action: 'add', title: 'Spec approved', description: 'Jana signs it off.',
      links: [{ label: '', url: 'https://example.test/spec' }] })
    assert.deepEqual(evals.progress, { total: 2, checked: 0 })
    const [first, second] = evals.evals
    assert.deepEqual(first!.links, [doc])
    assert.equal(second!.description, 'Jana signs it off.')

    evals = await write({ action: 'update', evalId: first!.id, checked: true })
    const checkedAt = evals.evals[0]!.checkedAt
    assert.ok(checkedAt)
    assert.deepEqual(evals.progress, { total: 2, checked: 1 })
    assert.deepEqual(await progressOnRecord(), { total: 2, checked: 1 })
    // Ticking again keeps when it was first ticked; editing keeps the tick.
    evals = await write({ action: 'update', evalId: first!.id, checked: true, title: 'Exports open in Excel 365' })
    assert.equal(evals.evals[0]!.checkedAt, checkedAt)
    assert.equal(evals.evals[0]!.title, 'Exports open in Excel 365')
    assert.deepEqual(evals.evals[0]!.links, [doc])

    evals = await write({ action: 'reorder', evalIds: [second!.id, first!.id] })
    assert.deepEqual(evals.evals.map((entry) => entry.id), [second!.id, first!.id])
    assert.deepEqual(await writeTaskEvals(prisma, actor, {
      taskId: task.id, change: { action: 'reorder', evalIds: [first!.id, first!.id] },
    }), { error: 'EVAL_ORDER_INVALID' })
    assert.deepEqual(await writeTaskEvals(prisma, actor, {
      taskId: task.id, change: { action: 'update', evalId: randomUUID(), checked: true },
    }), { error: 'EVAL_NOT_FOUND' })
    await assert.rejects(writeTaskEvals(prisma, actor, {
      taskId: task.id, change: { action: 'update', evalId: first!.id, links: [{ label: 'x', url: 'javascript:alert(1)' }] },
    }))

    evals = await write({ action: 'update', evalId: first!.id, checked: false })
    assert.equal(evals.evals[1]!.checkedAt, null)
    evals = await write({ action: 'remove', evalId: second!.id })
    assert.deepEqual(evals.evals.map((entry) => entry.id), [first!.id])
    assert.deepEqual((await prisma.taskEval.findMany({ where: { taskId: task.id } })).map((row) => row.sequence), [0])
    assert.deepEqual(await progressOnRecord(), { total: 1, checked: 0 })

    // Ticking never moves the ticket.
    await write({ action: 'update', evalId: first!.id, checked: true })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).status, task.status)

    const history = await prisma.taskEvent.findMany({ where: { taskId: task.id, eventType: 'evals_updated' } })
    assert.equal(history.length, 8)
    assert.ok(history.every((event) => (event.payload as { by: string }).by === actor.userId))

    // A stored link that no longer validates is left out of the read rather than failing it.
    await prisma.taskEval.update({ where: { id: first!.id }, data: { links: [doc, { url: 'ftp://old' }] } })
    const read = await getTaskEvals(prisma, actor, task.id)
    assert.ok(!('error' in read))
    assert.deepEqual(read.evals.evals[0]!.links, [doc])
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})
