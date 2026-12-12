import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getTaskChecklist, writeTaskChecklist, type TaskActor } from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('task-owned checklists preserve work through editing, enforce ticket/team reach, and never touch private to-dos', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userIds = [randomUUID(), randomUUID()]
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `checklists-${organizationId}` } })
    await prisma.user.createMany({ data: userIds.map((id) => ({ id, displayName: 'Checklist tester', email: `${id}@example.test` })) })
    await prisma.organizationMember.createMany({ data: userIds.map((userId) => ({ userId, organizationId, role: 'member' })) })
    const project = await prisma.project.create({ data: { organizationId, name: 'Checklist project', visibility: 'protected' } })
    const team = await prisma.team.create({ data: { name: 'Checklist team', projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: userIds[0]!, role: 'member' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Release' } })
    const privateAgent = await prisma.agent.create({ data: { organizationId, name: 'Private agent',
      agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user',
    } })
    const template = await prisma.agentTodoTemplate.create({ data: {
      teamId: team.id,
      agentId: privateAgent.id, organizationId, principalUserId: userIds[0], authorType: 'user',
      name: 'Private template', status: 'active', steps: [{ key: 'private', title: 'Private step', instructions: '' }],
    } })
    const privateTodo = await prisma.agentTodo.create({ data: {
      teamId: team.id,
      agentId: privateAgent.id, organizationId, principalUserId: userIds[0], title: 'Private work',
      templateId: template.id, templateVersion: template.version,
      steps: { create: [{ key: 'private', sequence: 0, title: 'Private step', instructions: '' }] },
    }, include: { steps: true } })
    const actor: TaskActor = { organizationId, teamId: team.id, userId: userIds[0]!, isOrganizationAdmin: false,
      origin: { kind: 'session' } }
    const stranger: TaskActor = { ...actor, userId: userIds[1]! }
    const wrongTeam: TaskActor = { ...actor, teamId: randomUUID(), isOrganizationAdmin: true }
    const write = async (change: Parameters<typeof writeTaskChecklist>[2]['change']) => {
      const value = await writeTaskChecklist(prisma, actor, { taskId: task.id, change })
      assert.ok(!('error' in value), JSON.stringify(value))
      return value.checklist
    }
    assert.deepEqual(await getTaskChecklist(prisma, stranger, task.id), { error: 'NOT_FOUND' })
    assert.deepEqual(await writeTaskChecklist(prisma, wrongTeam, {
      taskId: task.id, change: { action: 'create', title: 'Hidden', steps: [] },
    }), { error: 'NOT_FOUND' })
    let list = await write({ action: 'create', title: 'Release checks', steps: [
      { title: 'Build', instructions: '' }, { title: 'Deploy', instructions: 'Check health.' },
    ] })
    const first = list!.steps[0]!
    const second = list!.steps[1]!
    assert.equal(first.instructions, '')
    list = await write({ action: 'update', stepKey: first.key, completed: true, result: 'Passed' })
    const completedAt = list!.steps[0]!.completedAt
    list = await write({ action: 'update', stepKey: first.key, title: 'Compile', instructions: 'Build all packages.' })
    assert.equal(list!.steps[0]!.result, 'Passed')
    assert.equal(list!.steps[0]!.completedAt, completedAt)
    list = await write({ action: 'reorder', stepKeys: [second.key, first.key] })
    assert.equal(list!.steps[1]!.id, first.id)
    assert.equal(list!.steps[1]!.result, 'Passed')
    assert.deepEqual(await writeTaskChecklist(prisma, actor, {
      taskId: task.id, change: { action: 'reorder', stepKeys: [first.key, first.key] },
    }), { error: 'CHECKLIST_ORDER_INVALID' })
    await write({ action: 'rename', title: 'Production checks' })
    await write({ action: 'remove', stepKey: second.key })
    list = await write({ action: 'add', title: 'Verify', instructions: '' })
    assert.equal(list!.steps.length, 2)
    assert.equal(list!.steps[0]!.id, first.id)
    list = await write({ action: 'update', stepKey: first.key, completed: false, result: null })
    assert.equal(list!.steps[0]!.completedAt, null)
    assert.equal(list!.steps[0]!.result, null)
    assert.equal((await prisma.taskChecklist.findUnique({ where: { taskId: task.id } }))!.title, 'Production checks')
    const history = await prisma.taskEvent.findMany({ where: { taskId: task.id } })
    assert.equal(history.length, 8)
    assert.ok(history.every((event) => (event.payload as { by: string }).by === actor.userId))
    assert.deepEqual(await prisma.agentTodo.findUnique({
      where: { id: privateTodo.id }, include: { steps: true },
    }), privateTodo)
    assert.deepEqual(await prisma.agentTodoTemplate.findUnique({ where: { id: template.id } }), template)
    assert.equal(await write({ action: 'delete' }), null)
    assert.equal(await prisma.taskChecklistStep.count({ where: { checklistId: list!.id } }), 0)
    const historical = await prisma.taskChecklist.create({ data: {
      organizationId, taskId: task.id, title: 'Historical checklist', sourceTemplateId: randomUUID(),
      sourceTemplateVersion: 7, steps: { create: [{ key: 'old-step', sequence: 0, title: 'Old work',
        instructions: 'Keep these instructions', completedAt: new Date(), result: 'Keep this result' }] },
    }, include: { steps: true } })
    await write({ action: 'rename', title: 'Continued work' })
    const continued = await prisma.taskChecklist.findUniqueOrThrow({
      where: { id: historical.id }, include: { steps: true },
    })
    assert.equal(continued.sourceTemplateId, historical.sourceTemplateId)
    assert.equal(continued.sourceTemplateVersion, 7)
    assert.deepEqual(continued.steps, historical.steps)
    await write({ action: 'add', title: 'Next step', instructions: '' })
    assert.equal((await prisma.taskChecklistStep.findUniqueOrThrow({ where: { id: historical.steps[0]!.id } })).result,
      'Keep this result')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  }
})
