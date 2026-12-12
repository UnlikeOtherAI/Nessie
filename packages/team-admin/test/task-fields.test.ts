import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import {
  createBoard,
  createTaskFieldDefinition,
  deleteTaskFieldDefinition,
  listBoardTasks,
  listBoards,
  listTaskFieldDefinitions,
  updateBoard,
  updateProjectTask,
  validateFieldValuesPatch,
} from '../src/index.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const definition = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  projectId: '22222222-2222-4222-8222-222222222222',
  name: 'Type',
  type: 'select' as const,
  position: 0,
  showOnCard: false,
  options: [
    { id: 'bug', label: 'Bug' },
    { id: 'chore', label: 'Chore', retiredAt: '2026-01-01T00:00:00.000Z' },
  ],
  config: {},
  ...over,
})

test('a select value must be a live option', () => {
  const definitions = [definition()]
  assert.equal(validateFieldValuesPatch(definitions, { [definition().id]: 'bug' }), null)
  assert.deepEqual(validateFieldValuesPatch(definitions, { [definition().id]: 'nope' }), {
    error: 'FIELD_VALUE_INVALID',
    fieldId: definition().id,
    reason: 'not an available option',
  })
  // A retired option leaves every picker, so it can no longer be set.
  assert.equal(
    (validateFieldValuesPatch(definitions, { [definition().id]: 'chore' }) as { error: string })
      .error,
    'FIELD_VALUE_INVALID',
  )
})

test('clearing a field is always allowed', () => {
  assert.equal(validateFieldValuesPatch([definition()], { [definition().id]: null }), null)
})

test('a value for a field this project does not define is refused', () => {
  assert.deepEqual(validateFieldValuesPatch([], { [definition().id]: 'bug' }), {
    error: 'FIELD_UNKNOWN',
    fieldId: definition().id,
  })
})

test('a url field takes https only', () => {
  const url = definition({ type: 'url' as const, options: [] })
  assert.equal(validateFieldValuesPatch([url], { [url.id]: 'https://example.test/x' }), null)
  for (const bad of ['http://example.test', 'javascript:alert(1)', 'data:text/html,x']) {
    assert.equal(
      (validateFieldValuesPatch([url], { [url.id]: bad }) as { error: string }).error,
      'FIELD_VALUE_INVALID',
      bad,
    )
  }
})

test('a number field honours its bounds', () => {
  const points = definition({ type: 'number' as const, options: [], config: { min: 0, max: 10 } })
  assert.equal(validateFieldValuesPatch([points], { [points.id]: 5 }), null)
  assert.equal(
    (validateFieldValuesPatch([points], { [points.id]: 11 }) as { error: string }).error,
    'FIELD_VALUE_INVALID',
  )
  assert.equal(
    (validateFieldValuesPatch([points], { [points.id]: 'five' }) as { error: string }).error,
    'FIELD_VALUE_INVALID',
  )
})

type Seed = { organizationId: string; projectId: string; taskId: string; userId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Field tester', email: `fields-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `fields-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const task = await prisma.task.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      status: 'inbox',
      title: 'Field task',
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    taskId: task.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

runDatabaseTest('a board filtered on an option shows only matching cards', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    // Seed the project's default board first: `listBoards` only lazily creates
    // one when the project has none, so creating the filtered board ahead of it
    // would leave that board as the project's only one.
    const [defaultBoard] = await listBoards(prisma, project)
    assert.ok(defaultBoard)

    const field = await createTaskFieldDefinition(prisma, project, {
      name: 'Type',
      type: 'select',
      options: [
        { id: 'bug', label: 'Bug' },
        { id: 'chore', label: 'Chore' },
      ],
    })
    assert.ok('id' in field)

    const bugsOnly = await createBoard(prisma, project, { name: 'Bugs' })
    assert.ok('columns' in bugsOnly)

    // Both cards live on the board being filtered: a board owns its tickets,
    // so the filter narrows the board's own set rather than the project's.
    const other = await prisma.task.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        boardId: bugsOnly.id,
        status: 'inbox',
        title: 'Chore task',
      },
    })
    await prisma.task.update({
      where: { id: seeded.taskId },
      data: { boardId: bugsOnly.id },
    })
    await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [field.id]: 'bug' } },
    })
    await updateProjectTask(prisma, {
      taskId: other.id,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [field.id]: 'chore' } },
    })

    const filtered = await updateBoard(prisma, project.id, bugsOnly.id, {
      filter: { sources: 'all', field: { fieldId: field.id, optionIds: ['bug'] } },
    })
    assert.ok('columns' in filtered)

    const { tasks } = await listBoardTasks(prisma, filtered, { limit: 50 })
    assert.deepEqual(
      tasks.map((task) => task.title),
      ['Field task'],
    )

    // Clearing the filter shows both again, so the narrowing is the filter's
    // and not something the field did to the tasks.
    const unfiltered = await updateBoard(prisma, project.id, bugsOnly.id, {
      filter: { sources: 'all' },
    })
    assert.ok('columns' in unfiltered)
    assert.equal((await listBoardTasks(prisma, unfiltered, { limit: 50 })).tasks.length, 2)
    // And neither card is on the project's default board any more.
    assert.deepEqual((await listBoardTasks(prisma, defaultBoard, { limit: 50 })).tasks, [])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('deleting a definition clears the values every task held', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const field = await createTaskFieldDefinition(prisma, project, {
      name: 'Estimate',
      type: 'number',
    })
    assert.ok('id' in field)
    await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [field.id]: 3 } },
    })
    const before = await prisma.task.findUniqueOrThrow({
      where: { id: seeded.taskId },
      select: { fieldValues: true },
    })
    assert.deepEqual(before.fieldValues, { [field.id]: 3 })

    assert.deepEqual(await deleteTaskFieldDefinition(prisma, project.id, field.id), { ok: true })

    const after = await prisma.task.findUniqueOrThrow({
      where: { id: seeded.taskId },
      select: { fieldValues: true },
    })
    assert.deepEqual(after.fieldValues, {})
    assert.deepEqual(await listTaskFieldDefinitions(prisma, project.id), [])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a patch merges rather than replacing the whole bag', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const first = await createTaskFieldDefinition(prisma, project, { name: 'A', type: 'text' })
    const second = await createTaskFieldDefinition(prisma, project, { name: 'B', type: 'text' })
    assert.ok('id' in first && 'id' in second)

    await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [first.id]: 'one', [second.id]: 'two' } },
    })
    // Touch only the first: the second must survive untouched.
    const updated = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [first.id]: 'changed' } },
    })
    assert.ok(!('error' in updated))
    assert.deepEqual(updated.fieldValues, { [first.id]: 'changed', [second.id]: 'two' })

    // …and null clears just that key.
    const cleared = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      fields: { fieldValues: { [first.id]: null } },
    })
    assert.ok(!('error' in cleared))
    assert.deepEqual(cleared.fieldValues, { [second.id]: 'two' })
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('user custom field validates UUIDs, checks selected-team roster, and clears with null', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  const suffix = randomUUID()
  const [teamMember, siblingMember] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Team Person', email: `tf-team-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Sibling Person', email: `tf-sib-${suffix}@example.test` } }),
  ])
  try {
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: seeded.organizationId, userId: teamMember.id, role: 'member' },
        { organizationId: seeded.organizationId, userId: siblingMember.id, role: 'member' },
      ],
    })
    const teamA = await prisma.team.create({ data: { name: `team-a-${suffix}`, projectId: seeded.projectId } })
    const siblingProject = await prisma.project.create({
      data: { name: `sib-proj-${suffix}`, organizationId: seeded.organizationId },
    })
    const teamB = await prisma.team.create({ data: { name: `team-b-${suffix}`, projectId: siblingProject.id } })
    await prisma.teamMember.createMany({
      data: [
        { teamId: teamA.id, userId: teamMember.id },
        { teamId: teamB.id, userId: siblingMember.id },
      ],
    })
    const actorContext = {
      actor: { actorType: 'user' as const, actorId: teamMember.id, role: 'member' as const },
      tenant: { organizationId: seeded.organizationId, teamId: teamA.id },
      actionContext: { requestId: randomUUID() },
    }
    const project = { id: seeded.projectId, organizationId: seeded.organizationId }
    const ownerField = await createTaskFieldDefinition(prisma, project, { name: 'Reviewer', type: 'user' })
    assert.ok('id' in ownerField)

    // Non-UUID strings return FIELD_VALUE_INVALID without hitting Postgres UUID cast errors.
    const malformed = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      actorContext,
      fields: { fieldValues: { [ownerField.id]: 'not-a-uuid' } },
    })
    assert.ok('error' in malformed && malformed.error === 'FIELD_VALUE_INVALID')

    // Sibling-team organization member is refused under selected-team authority.
    const sibling = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      actorContext,
      fields: { fieldValues: { [ownerField.id]: siblingMember.id } },
    })
    assert.ok('error' in sibling && sibling.error === 'FIELD_VALUE_INVALID')

    // Selected-team member succeeds, and null clears cleanly.
    const accepted = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      actorContext,
      fields: { fieldValues: { [ownerField.id]: teamMember.id } },
    })
    assert.ok(!('error' in accepted))
    assert.equal(accepted.fieldValues[ownerField.id], teamMember.id)

    const cleared = await updateProjectTask(prisma, {
      taskId: seeded.taskId,
      organizationId: seeded.organizationId,
      actorContext,
      fields: { fieldValues: { [ownerField.id]: null } },
    })
    assert.ok(!('error' in cleared))
    assert.equal(cleared.fieldValues[ownerField.id], undefined)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.user.deleteMany({ where: { id: { in: [teamMember.id, siblingMember.id] } } })
    await prisma.$disconnect()
  }
})
