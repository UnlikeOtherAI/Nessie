import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AgentTodoListItem } from '@nessie/schemas'
import type { LightMyRequestResponse } from 'fastify'

import {
  cleanupAgentTodoRoutes,
  createAgentTodoRouteApp,
  seedAgentTodoRoutes,
  type AgentTodoRouteSeed,
} from './agent-todo-route-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const responseData = <T>(response: LightMyRequestResponse): T =>
  (response.json() as { data: T }).data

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

const itemKey = (item: AgentTodoListItem): string =>
  `${item.kind}:${item.kind === 'todo' ? item.todo.id : item.template.id}`

dbTest('combined agent to-do catalogue pages across kinds and moves backward on equal timestamps', async () => {
  await withDatabase(async (prisma, seed) => {
    const app = createAgentTodoRouteApp(prisma, seed, 'owner')
    const outsider = createAgentTodoRouteApp(prisma, seed, 'outsider')
    const prefix = `/api/v1/agents/${seed.agentId}`
    try {
      const templateIds: string[] = []
      for (const name of ['Alpha template', 'Archived template']) {
        const created = await app.inject({
          method: 'POST',
          payload: {
            name,
            status: 'active',
            steps: [{ instructions: 'Do the work.', title: 'Work' }],
          },
          url: `${prefix}/todo-templates`,
        })
        assert.equal(created.statusCode, 201)
        const template = responseData<{ id: string }>(created)
        templateIds.push(template.id)
        if (name.startsWith('Archived')) {
          const archived = await app.inject({
            method: 'POST',
            payload: {},
            url: `${prefix}/todo-templates/${template.id}/archive`,
          })
          assert.equal(archived.statusCode, 200)
        }
      }

      const todoIds: string[] = []
      for (const title of ['Alpha todo', 'Beta todo', 'Gamma todo']) {
        const created = await app.inject({
          method: 'POST',
          payload: { title, steps: [{ instructions: 'Do the work.', title: 'Work' }] },
          url: `${prefix}/todos`,
        })
        assert.equal(created.statusCode, 201)
        todoIds.push(responseData<{ id: string }>(created).id)
      }

      // Cross-table IDs may coincide. The kind is the final deterministic key
      // for a timestamp and ID tie, and is also part of the opaque cursor.
      await prisma.agentTodoTemplate.update({
        where: { id: templateIds[1] },
        data: { id: todoIds[0] },
      })
      templateIds[1] = todoIds[0]!

      const tiedAt = new Date('2026-10-01T12:00:00.000Z')
      await prisma.agentTodo.updateMany({ where: { id: { in: todoIds } }, data: { createdAt: tiedAt } })
      await prisma.agentTodoTemplate.updateMany({ where: { id: { in: templateIds } }, data: { createdAt: tiedAt } })

      const first = await app.inject({ method: 'GET', url: `${prefix}/todo-items?limit=2` })
      assert.equal(first.statusCode, 200)
      const firstBody = first.json() as {
        data: AgentTodoListItem[]
        meta: { total: number; nextCursor: string | null }
      }
      assert.equal(firstBody.meta.total, 5)
      assert.equal(firstBody.data.length, 2)
      assert.ok(firstBody.meta.nextCursor)

      const second = await app.inject({
        method: 'GET',
        url: `${prefix}/todo-items?limit=2&cursor=${encodeURIComponent(firstBody.meta.nextCursor!)}&direction=forward`,
      })
      assert.equal(second.statusCode, 200)
      const secondBody = second.json() as {
        data: AgentTodoListItem[]
        meta: { nextCursor: string | null; prevCursor: string | null; total: number }
      }
      assert.equal(secondBody.meta.total, 5)
      assert.equal(secondBody.data.length, 2)
      assert.ok(secondBody.meta.nextCursor)
      const third = await app.inject({
        method: 'GET',
        url: `${prefix}/todo-items?limit=2&cursor=${encodeURIComponent(secondBody.meta.nextCursor!)}&direction=forward`,
      })
      assert.equal(third.statusCode, 200)
      const thirdBody = third.json() as {
        data: AgentTodoListItem[]
        meta: { prevCursor: string | null; total: number }
      }
      assert.equal(thirdBody.meta.total, 5)
      assert.equal(thirdBody.data.length, 1)
      const allKeys = [...firstBody.data, ...secondBody.data, ...thirdBody.data].map(itemKey)
      assert.equal(new Set(allKeys).size, 5)
      assert.ok(allKeys.includes(`todo:${todoIds[0]}`) && allKeys.includes(`template:${todoIds[0]}`))
      const expected = [...allKeys].sort((left, right) => {
        const [leftKind, leftId] = left.split(':') as [string, string]
        const [rightKind, rightId] = right.split(':') as [string, string]
        const idOrder = leftId.localeCompare(rightId)
        return idOrder || (leftKind === rightKind ? 0 : leftKind === 'todo' ? -1 : 1)
      })
      assert.deepEqual(allKeys, expected)

      const previous = await app.inject({
        method: 'GET',
        url: `${prefix}/todo-items?limit=2&cursor=${encodeURIComponent(thirdBody.meta.prevCursor!)}&direction=backward`,
      })
      assert.equal(previous.statusCode, 200)
      assert.deepEqual(
        (previous.json() as { data: AgentTodoListItem[] }).data.map(itemKey),
        secondBody.data.map(itemKey),
      )

      const previousAgain = await app.inject({
        method: 'GET',
        url: `${prefix}/todo-items?limit=2&cursor=${encodeURIComponent(secondBody.meta.prevCursor!)}&direction=backward`,
      })
      assert.deepEqual(
        (previousAgain.json() as { data: AgentTodoListItem[] }).data.map(itemKey),
        firstBody.data.map(itemKey),
      )

      const templateDetail = await app.inject({
        method: 'GET',
        url: `${prefix}/todo-templates/${templateIds[0]}`,
      })
      assert.equal(templateDetail.statusCode, 200)
      assert.equal(responseData<{ id: string }>(templateDetail).id, templateIds[0])

      const malformed = await app.inject({ method: 'GET', url: `${prefix}/todo-items?cursor=bad` })
      assert.equal(malformed.statusCode, 400)
      const denied = await outsider.inject({ method: 'GET', url: `${prefix}/todo-items` })
      assert.equal(denied.statusCode, 404)
    } finally {
      await Promise.all([app.close(), outsider.close()])
    }
  })
})
