import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  AGENT_TODO_ERROR_CODES,
  AgentTodoError,
  createAgentTodoFromTemplate,
  createAgentTodoTemplate,
  updateAgentTodoStep,
  updateAgentTodoTemplate,
} from '@nessie/team-admin'

import {
  cleanupAgentTodoRoutes,
  seedAgentTodoRoutes,
  type AgentTodoRouteSeed,
} from './agent-todo-route-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const withDatabase = async (
  run: (prisma: PrismaClient, seed: AgentTodoRouteSeed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  let seed: AgentTodoRouteSeed | undefined
  try {
    seed = await seedAgentTodoRoutes(prisma)
    await run(prisma, seed)
  } finally {
    if (seed) await cleanupAgentTodoRoutes(prisma, seed)
    await prisma.$disconnect()
  }
}

dbTest('a private template can repeat a saved step and give the copy its own progress', async () => {
  await withDatabase(async (prisma, seed) => {
    const scope = {
      agentId: seed.agentId,
      createdByUserId: seed.ownerId,
      organizationId: seed.organizationId,
      principalUserId: seed.ownerId,
      teamId: seed.teamId,
    }
    const check = { title: 'New 1', instructions: 'Verify the result.' }
    const template = await createAgentTodoTemplate(prisma, {
      ...scope, authorType: 'user', name: 'Before and after', proposedByRunId: null, status: 'active', steps: [check],
    })
    const saved = await updateAgentTodoTemplate(prisma, {
      ...scope, templateId: template.id, version: template.version, steps: [check, ...template.steps],
    })
    assert.ok(saved)
    assert.equal(saved.version, template.version + 1)
    assert.deepEqual(saved.steps.map(step => step.key), ['new-1-2', 'new-1'])
    const todo = await createAgentTodoFromTemplate(prisma, { ...scope, templateId: template.id })
    assert.equal(todo.visibility, 'private')
    assert.deepEqual(todo.steps.map(step => step.key), ['new-1-2', 'new-1'])
    assert.equal(new Set(todo.steps.map(step => step.id)).size, 2)
    const changed = await updateAgentTodoStep(prisma, {
      ...scope, actor: { id: seed.ownerId, type: 'user' }, key: 'new-1-2', status: 'completed', todoId: todo.id,
    })
    assert.deepEqual(changed.steps.map(step => step.status), ['completed', 'pending'])
  })
})

dbTest('concurrent template edits refuse the stale writer', async () => {
  await withDatabase(async (prisma, seed) => {
    const template = await createAgentTodoTemplate(prisma, {
      agentId: seed.agentId,
      authorType: 'user',
      createdByUserId: seed.ownerId,
      name: 'Concurrent edits',
      organizationId: seed.organizationId,
      teamId: seed.teamId,
      proposedByRunId: null,
      status: 'draft',
      steps: [{ instructions: 'Start here.', key: 'start', title: 'Start' }],
    })
    const results = await Promise.allSettled([
      updateAgentTodoTemplate(prisma, {
        agentId: seed.agentId,
        createdByUserId: seed.ownerId,
        name: 'First edit',
        organizationId: seed.organizationId,
        teamId: seed.teamId,
        templateId: template.id,
        version: template.version,
      }),
      updateAgentTodoTemplate(prisma, {
        agentId: seed.agentId,
        createdByUserId: seed.ownerId,
        name: 'Second edit',
        organizationId: seed.organizationId,
        teamId: seed.teamId,
        templateId: template.id,
        version: template.version,
      }),
    ])

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
    const rejected = results.find((result) => result.status === 'rejected')
    assert.equal(rejected?.status, 'rejected')
    if (rejected?.status !== 'rejected') return
    assert.ok(rejected.reason instanceof AgentTodoError)
    assert.equal(rejected.reason.code, AGENT_TODO_ERROR_CODES.TEMPLATE_CHANGED)
    assert.equal(
      (await prisma.agentTodoTemplate.findUnique({ where: { id: template.id } }))?.version,
      template.version + 1,
    )
  })
})
