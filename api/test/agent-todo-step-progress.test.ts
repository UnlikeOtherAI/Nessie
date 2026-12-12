import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AgentTodoRecord } from '@nessie/schemas'
import { updateAgentTodoStep } from '@nessie/team-admin'

import {
  cleanupAgentTodoRoutes,
  createAgentTodoRouteApp,
  seedAgentTodoRoutes,
} from './agent-todo-route-fixture.js'

/**
 * A to-do step's counts (docs/plans/2026-10-05-finance-agent §3): what the
 * agent records with `todo_step_update` comes back on every step the read API
 * returns, and a later update that does not count leaves the count alone.
 */
const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a step’s counts round-trip through the to-do read API', async () => {
  const prisma = new PrismaClient()
  const seed = await seedAgentTodoRoutes(prisma)
  const app = createAgentTodoRouteApp(prisma, seed, 'member')
  try {
    const created = await app.inject({
      method: 'POST',
      payload: {
        steps: [{ key: 'ebay', title: 'eBay orders', instructions: 'Read three years of orders.' }],
        title: 'VAT catch-up',
      },
      url: `/api/agents/${seed.agentId}/todos`,
    })
    assert.equal(created.statusCode, 201, created.body)
    const todo = (created.json() as { data: AgentTodoRecord }).data
    assert.equal(todo.steps[0]?.progress ?? null, null, 'nothing is counted until a run counts it')

    const progress = { done: 37, failed: 3, total: 61, unit: 'orders' }
    const counted = await updateAgentTodoStep(prisma, {
      actor: { id: seed.agentId, type: 'agent' },
      agentId: seed.agentId,
      key: 'ebay',
      organizationId: seed.organizationId,
      progress,
      status: 'running',
      teamId: seed.teamId,
      todoId: todo.id,
    })
    assert.deepEqual(counted.steps[0]?.progress, progress)

    const read = await app.inject({ method: 'GET', url: `/api/agents/${seed.agentId}/todos/${todo.id}` })
    assert.equal(read.statusCode, 200, read.body)
    assert.deepEqual((read.json() as { data: AgentTodoRecord }).data.steps[0]?.progress, progress)

    // A status change with no count keeps the last count, as a note is kept.
    await updateAgentTodoStep(prisma, {
      actor: { id: seed.agentId, type: 'agent' },
      agentId: seed.agentId,
      key: 'ebay',
      organizationId: seed.organizationId,
      status: 'completed',
      teamId: seed.teamId,
      todoId: todo.id,
    })
    const again = await app.inject({ method: 'GET', url: `/api/agents/${seed.agentId}/todos/${todo.id}` })
    const step = (again.json() as { data: AgentTodoRecord }).data.steps[0]
    assert.equal(step?.status, 'completed')
    assert.deepEqual(step?.progress, progress)

    const patch = (payload: Record<string, unknown>) => app.inject({
      method: 'POST', payload,
      url: `/api/agents/${seed.agentId}/todos/${todo.id}/steps/ebay`,
    })
    const invalid = await patch({ status: 'completed', progress: { done: 62, total: 61 } })
    assert.equal(invalid.statusCode, 400, invalid.body)
    const preserved = await patch({ status: 'completed' })
    assert.equal(preserved.statusCode, 200, preserved.body)
    assert.deepEqual(preserved.json().data.steps[0].progress, progress)
    const cleared = await patch({ status: 'completed', progress: null })
    assert.equal(cleared.statusCode, 200, cleared.body)
    assert.equal(cleared.json().data.steps[0].progress, null)
    assert.equal(cleared.json().data.steps[0].status, 'completed')
    const clearedRead = await app.inject({ method: 'GET', url: `/api/agents/${seed.agentId}/todos/${todo.id}` })
    assert.equal(clearedRead.json().data.steps[0].progress, null)
    const persistedTodo = await prisma.agentTodo.findUniqueOrThrow({ where: { id: todo.id }, select: { steps: true } })
    const persisted = (persistedTodo.steps as Array<{ id: string; progress: unknown }>).find((s) => s.id === todo.steps[0]!.id)!
    assert.equal(persisted.progress, null)
    await assert.rejects(updateAgentTodoStep(prisma, {
      actor: { id: seed.agentId, type: 'agent' }, agentId: seed.agentId, key: 'ebay',
      organizationId: seed.organizationId, teamId: seed.teamId, todoId: todo.id,
      progress: { done: 2, total: 5 }, status: 'completed',
    }), /person set this step/)
  } finally {
    await app.close()
    await cleanupAgentTodoRoutes(prisma, seed)
    await prisma.$disconnect()
  }
})
