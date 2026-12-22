import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { TASK_DEPENDENCY_LIMIT } from '@nessie/schemas'

import {
  changeTaskDependencies, countOpenDependencies, createProjectTask, personReadableTaskWhere, readTaskDependencies,
  type TaskDependencyChangeResult, type TaskDependencyError,
} from '../src/index.js'
import { eventsOf, seedTaskActivity } from './task-activity-db-fixture.js'

/**
 * Ticket dependencies on a real database
 * (docs/standards/ticket-numbers-and-dependencies.md → "Dependencies").
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: { after: (fn: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const s = await seedTaskActivity(prisma)
  t.after(async () => {
    await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { archivedAt: null } })
    await s.cleanup()
    await prisma.$disconnect()
  })
  await prisma.project.update({ where: { id: s.projectId }, data: { abbreviation: 'ERP' } })
  // Somebody outside it may know that it exists, and read none of its tickets.
  await prisma.project.update({ where: { id: s.otherProjectId }, data: { visibility: 'protected' } })
  const ticket = async (title: string, projectId = s.projectId, status: 'inbox' | 'done' | 'cancelled' = 'inbox') =>
    (await prisma.task.create({
      data: { organizationId: s.organizationId, projectId, title, status }, select: { id: true },
    })).id
  const change = (taskId: string, input: { add?: string[]; remove?: string[] }, client = prisma) =>
    changeTaskDependencies(client, s.member, { taskId, ...input })
  const waitsFor = async (taskId: string) =>
    (await prisma.taskDependency.findMany({ where: { taskId } })).map((edge) => edge.dependsOnTaskId).sort()
  const reader = async (actor = s.member) => ({
    visible: await personReadableTaskWhere(prisma, actor), isReadable: async () => true,
  })
  return { prisma, s, ticket, change, waitsFor, reader }
}

const ok = (outcome: TaskDependencyChangeResult | TaskDependencyError): TaskDependencyChangeResult => {
  if ('error' in outcome) assert.fail(`refused: ${outcome.error}`)
  return outcome
}

runDatabaseTest('a ticket waits for several, several wait for it, and each side reads the other', async (t) => {
  const { prisma, change, ticket, waitsFor, reader } = await setup(t)
  const [design, api, app, release] = [await ticket('Design'), await ticket('API', undefined, 'done'),
    await ticket('App'), await ticket('Release')]
  assert.deepEqual(ok(await change(app, { add: [design, api, design] })).added.sort(), [design, api].sort())
  ok(await change(release, { add: [app, design] }))
  // Again is no change and no history.
  assert.deepEqual(ok(await change(app, { add: [design] })).added, [])
  assert.equal((await eventsOf(prisma, app, 'dependencies_changed')).length, 1)

  const both = await readTaskDependencies(prisma, app, await reader())
  assert.deepEqual(both.dependencies.map((row) => row.title).sort(), ['API', 'Design'])
  assert.deepEqual(both.blocking.map((row) => row.title), ['Release'])
  assert.match(both.dependencies[0]!.key ?? '', /^ERP-\d+$/)
  const counts = await countOpenDependencies(prisma, [design, app, release], await reader())
  assert.deepEqual([counts.get(design), counts.get(app), counts.get(release)], [undefined, 1, 2])

  assert.deepEqual(ok(await change(app, { remove: [design] })).removed, [design])
  assert.deepEqual(ok(await change(app, { remove: [design] })).removed, [])
  assert.deepEqual(await waitsFor(app), [api])
  const history = await eventsOf(prisma, app, 'dependencies_changed')
  assert.deepEqual(history.map((event) => [event.added, event.removed].map((ids) => (ids as string[]).length)),
    [[2, 0], [0, 1]])
  await prisma.task.delete({ where: { id: api } })
  assert.deepEqual(await waitsFor(app), [])
})

runDatabaseTest('a circle is refused, direct or through others, and names the tickets it runs through', async (t) => {
  const { change, ticket, waitsFor } = await setup(t)
  const [a, b, c, free] = [await ticket('A'), await ticket('B'), await ticket('C'), await ticket('Free')]
  assert.deepEqual(await change(a, { add: [a] }), { error: 'DEPENDENCY_SELF', dependsOnTaskId: a })
  ok(await change(a, { add: [b] }))
  ok(await change(b, { add: [c] }))
  const direct = await change(b, { add: [a] })
  assert.ok('error' in direct && direct.error === 'DEPENDENCY_CYCLE')
  assert.deepEqual(direct.path?.map((step) => step.title), ['A', 'B'])
  // One bad ticket in a batch adds none.
  const transitive = await change(c, { add: [free, a] })
  assert.ok('error' in transitive && transitive.error === 'DEPENDENCY_CYCLE')
  assert.equal(transitive.dependsOnTaskId, a)
  assert.deepEqual(transitive.path?.map((step) => step.title), ['A', 'B', 'C'])
  assert.ok(transitive.path?.every((step) => /^ERP-\d+$/.test(step.key ?? '')))
  assert.deepEqual(await waitsFor(c), [])
  // Taking one link out opens it again.
  ok(await change(a, { remove: [b] }))
  ok(await change(c, { add: [a] }))
})

runDatabaseTest('two people adding opposite halves of a circle at once: one is refused', async (t) => {
  const { prisma, change, ticket } = await setup(t)
  const second = new PrismaClient()
  t.after(() => second.$disconnect())
  for (let round = 0; round < 5; round += 1) {
    const [a, b] = [await ticket('A'), await ticket('B')]
    const outcomes = await Promise.all([change(a, { add: [b] }), change(b, { add: [a] }, second)])
    assert.deepEqual(outcomes.map((outcome) => ('error' in outcome ? outcome.error : 'added')).sort(),
      ['DEPENDENCY_CYCLE', 'added'])
    assert.equal(await prisma.taskDependency.count({ where: { taskId: { in: [a, b] } } }), 1)
  }
})

runDatabaseTest('a ticket the caller cannot read is not found, not shown, not counted and not named', async (t) => {
  const { prisma, s, change, ticket, reader } = await setup(t)
  const [a, b, hidden] = [await ticket('A'), await ticket('B'), await ticket('Hidden', s.otherProjectId)]
  assert.deepEqual(await change(a, { add: [b, hidden] }), { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: hidden })
  const missing = randomUUID()
  assert.deepEqual(await change(a, { add: [missing] }), { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: missing })
  // A -> hidden -> B, made by somebody in both projects.
  await prisma.projectMember.create({ data: { projectId: s.otherProjectId, userId: s.secondMemberId, role: 'member' } })
  for (const [taskId, add] of [[a, hidden], [hidden, b]] as const) {
    ok(await changeTaskDependencies(prisma, s.secondMember, { taskId, add: [add] }))
  }
  assert.deepEqual(await readTaskDependencies(prisma, a, await reader()), { dependencies: [], blocking: [] })
  assert.equal((await countOpenDependencies(prisma, [a], await reader())).size, 0)
  assert.equal((await readTaskDependencies(prisma, a, await reader(s.secondMember))).dependencies.length, 1)
  const refused = await change(b, { add: [a] })
  assert.deepEqual(refused, { error: 'DEPENDENCY_CYCLE', dependsOnTaskId: a }, 'no path through a hidden ticket')
  assert.deepEqual(await change(hidden, { add: [b] }), { error: 'NOT_FOUND' })
})

runDatabaseTest('nothing crosses teams, whoever asks', async (t) => {
  const { prisma, s, ticket } = await setup(t)
  const home = await prisma.project.create({ data: { organizationId: s.organizationId, name: 'Another team' } })
  const team = await prisma.team.create({ data: { name: 'Another', projectId: home.id } })
  await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
  const [mine, theirs] = [await ticket('Mine'), await ticket('Theirs', home.id)]
  assert.deepEqual(await changeTaskDependencies(prisma, { ...s.member, isOrganizationAdmin: true },
    { taskId: mine, add: [theirs] }), { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: theirs })
})

runDatabaseTest('a ticket takes no more than the limit', async (t) => {
  const { change, ticket, waitsFor } = await setup(t)
  const target = await ticket('Target')
  const many: string[] = []
  for (let index = 0; index < TASK_DEPENDENCY_LIMIT; index += 1) many.push(await ticket(`T${index}`))
  ok(await change(target, { add: many }))
  const extra = await ticket('One more')
  assert.deepEqual(await change(target, { add: [extra] }), { error: 'DEPENDENCY_LIMIT' })
  ok(await change(target, { add: [extra], remove: [many[0]!] }))
  assert.equal((await waitsFor(target)).length, TASK_DEPENDENCY_LIMIT)
})

runDatabaseTest('an archived project’s tickets keep the dependencies they have', async (t) => {
  const { prisma, s, change, ticket, waitsFor } = await setup(t)
  const [a, b, c] = [await ticket('A'), await ticket('B'), await ticket('C')]
  ok(await change(a, { add: [b] }))
  await prisma.project.update({ where: { id: s.projectId }, data: { archivedAt: new Date() } })
  await assert.rejects(change(a, { add: [c] }), /PROJECT_ARCHIVED/)
  await assert.rejects(change(a, { remove: [b] }), /PROJECT_ARCHIVED/)
  assert.deepEqual(await waitsFor(a), [b])
})

runDatabaseTest('a new ticket can wait from the start, for tickets its door can read', async (t) => {
  const { prisma, s, ticket, waitsFor } = await setup(t)
  const [a, b] = [await ticket('A'), await ticket('B')]
  const create = (dependsOnTaskIds: string[], readable: (id: string) => Promise<boolean>) => createProjectTask(prisma, {
    actorContext: { actor: { actorId: s.memberId, actorType: 'user' } } as never,
    organizationId: s.organizationId, createdByUserId: s.memberId, projectId: s.projectId, title: 'New ticket',
    origin: { kind: 'session' }, dependsOnTaskIds, parentReadable: readable,
  })
  const before = await prisma.task.count({ where: { projectId: s.projectId } })
  assert.deepEqual(await create([a, b], async (id) => id === a), { error: 'DEPENDENCY_NOT_FOUND', dependsOnTaskId: b })
  assert.equal(await prisma.task.count({ where: { projectId: s.projectId } }), before)
  const created = await create([a, b], async () => true)
  assert.ok(!('error' in created))
  assert.match(created.key ?? '', /^ERP-\d+$/)
  assert.deepEqual(await waitsFor(created.id), [a, b].sort())
})
