import assert from 'node:assert/strict'
import test from 'node:test'

import { isForeignKeyViolation, isTemplateVersionPinViolation, isUniqueViolation,
  templateSteps, withAgentTodoDatabase } from './agent-todos-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the database rejects an AgentTodo whose organization differs from its agent', async () => {
  await withAgentTodoDatabase(async (_prisma, value) => {
    const title = `Cross-organization to-do ${value.agentId}`
    await assert.rejects(() => value.original.runSession(value.otherSession, () =>
      value.original.prisma.agentTodo.create({
          data: {
            agentId: value.agentId,
            organizationId: value.otherOrganizationId,
            title,
          },
        })),
    isForeignKeyViolation, 'the composite organization/agent FK must reject a cross-organization to-do')
    const persisted = await value.original.runSession(value.otherSession, () =>
      value.original.prisma.agentTodo.findFirst({ where: { title }, select: { id: true } }))
    assert.equal(persisted, null, 'the cross-organization to-do must not persist')
  })
})

dbTest('the database rejects an AgentTodo using a template from another agent', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const title = `Wrong-agent template instance ${value.agentId}`
    const template = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Source agent template',
        organizationId: value.organizationId,
        steps: templateSteps,
      },
    })

    await assert.rejects(
      () =>
        prisma.agentTodo.create({
          data: {
            agentId: value.otherAgentId,
            organizationId: value.organizationId,
            templateId: template.id,
            templateVersion: template.version,
            title,
          },
        }),
      isForeignKeyViolation,
      'the composite agent/template FK must reject another agent\'s template',
    )
    const persisted = await prisma.agentTodo.findFirst({ where: { agentId: value.otherAgentId, templateId: template.id,
      title }, select: { id: true } })
    assert.equal(persisted, null, 'the wrong-agent template instance must not persist')
  })
})

dbTest('the database rejects a template to-do without its pinned version', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const title = `Unpinned template instance ${value.agentId}`
    const template = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Versioned template',
        organizationId: value.organizationId,
        steps: templateSteps,
      },
    })

    await assert.rejects(
      () =>
        prisma.agentTodo.create({
          data: {
            agentId: value.agentId,
            organizationId: value.organizationId,
            templateId: template.id,
            title,
          },
        }),
      isTemplateVersionPinViolation,
      'a template-backed to-do must pin the template version',
    )
    const persisted = await prisma.agentTodo.findFirst({ where: { agentId: value.agentId, templateId: template.id,
      title }, select: { id: true } })
    assert.equal(persisted, null, 'the unpinned template instance must not persist')
  })
})

dbTest('the database rejects duplicate AgentTodo step keys', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const todo = await prisma.agentTodo.create({
      data: {
        agentId: value.agentId,
        organizationId: value.organizationId,
        title: 'Unique step keys',
      },
    })

    await prisma.agentTodoStep.create({
      data: {
        instructions: 'Do this first.',
        key: 'same-key',
        sequence: 0,
        title: 'First',
        todoId: todo.id,
      },
    })

    await assert.rejects(
      () =>
        prisma.agentTodoStep.create({
          data: {
            instructions: 'This must not be accepted.',
            key: 'same-key',
            sequence: 1,
            title: 'Second',
            todoId: todo.id,
          },
        }),
      isUniqueViolation,
      'the per-to-do step key constraint must reject duplicate keys',
    )
  })
})

dbTest('the database rejects duplicate AgentTodo step sequences', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const todo = await prisma.agentTodo.create({
      data: {
        agentId: value.agentId,
        organizationId: value.organizationId,
        title: 'Unique step sequences',
      },
    })

    await prisma.agentTodoStep.create({
      data: {
        instructions: 'Do this first.',
        key: 'first-step',
        sequence: 0,
        title: 'First',
        todoId: todo.id,
      },
    })

    await assert.rejects(
      () =>
        prisma.agentTodoStep.create({
          data: {
            instructions: 'This must not occupy the same position.',
            key: 'second-step',
            sequence: 0,
            title: 'Second',
            todoId: todo.id,
          },
        }),
      isUniqueViolation,
      'the per-to-do sequence constraint must reject duplicate positions',
    )
  })
})

dbTest('deleting an AgentTodo cascades to its steps', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const todo = await prisma.agentTodo.create({
      data: {
        agentId: value.agentId,
        organizationId: value.organizationId,
        title: 'Cascade steps',
      },
    })
    const step = await prisma.agentTodoStep.create({
      data: {
        instructions: 'This row must be removed with its to-do.',
        key: 'cascade-step',
        sequence: 0,
        title: 'Cascade step',
        todoId: todo.id,
      },
    })

    await prisma.agentTodo.delete({ where: { id: todo.id } })

    assert.equal(
      await prisma.agentTodoStep.findUnique({ where: { id: step.id } }),
      null,
      'the step must not survive deletion of its parent to-do',
    )
  })
})

dbTest('the database restricts deleting a template that still has instances', async () => {
  await withAgentTodoDatabase(async (prisma, value) => {
    const template = await prisma.agentTodoTemplate.create({
      data: {
        agentId: value.agentId,
        authorType: 'user',
        name: 'Protected template',
        organizationId: value.organizationId,
        steps: templateSteps,
      },
    })
    await prisma.agentTodo.create({
      data: {
        agentId: value.agentId,
        organizationId: value.organizationId,
        templateId: template.id,
        templateVersion: template.version,
        title: 'Protected instance',
      },
    })

    await assert.rejects(
      () => prisma.agentTodoTemplate.delete({ where: { id: template.id } }),
      isForeignKeyViolation,
      'template deletion must be RESTRICT while an instance retains provenance',
    )
  })
})
