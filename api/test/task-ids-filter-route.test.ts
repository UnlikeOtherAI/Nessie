import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { registerTaskRoutes } from '../src/routes/tasks.js'
import { createRouteHarness } from './task-activity-route-harness.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

// A chat ticket list reads one page of its pointer through this filter
// (docs/standards/agent-cards.md → "A ticket list is the fourth presentational
// pointer"): exactly the tickets named, as the viewer may read them.
runDatabaseTest('GET /api/v1/tasks?ids= answers exactly the named tickets the viewer may read', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const [second, unasked] = await Promise.all(['Second', 'Not asked for'].map((title) =>
    prisma.task.create({
      data: { organizationId: h.ids.organizationId, projectId: h.ids.projectId, title, status: 'inbox' },
    })))
  const read = async (ids: string) => h.app.inject({ method: 'GET', url: `/api/v1/tasks?ids=${ids}` })

  const named = await read(`${h.ids.taskId},${second!.id}`)
  assert.equal(named.statusCode, 200, named.body)
  const titles = (JSON.parse(named.body).data as { id: string; title: string }[]).map((task) => task.title).sort()
  assert.deepEqual(titles, ['Second', 'Ticket'])
  assert.equal(titles.includes(unasked!.title!), false)

  // Somebody outside a protected project gets no rows: the card
  // counts what is missing instead of failing the whole page.
  await prisma.project.update({ where: { id: h.ids.projectId }, data: { visibility: 'protected' } })
  h.as(h.ids.outsiderId)
  const outside = await read(`${h.ids.taskId},${second!.id}`)
  assert.equal(outside.statusCode, 200, outside.body)
  assert.deepEqual(JSON.parse(outside.body).data, [])
  h.as(h.ids.memberId)

  // An id list that does not parse is refused, never dropped: dropping it
  // would answer with every ticket the viewer can read.
  for (const ids of ['', 'not-a-uuid', Array.from({ length: 51 }, () => randomUUID()).join(',')]) {
    const refused = await read(ids)
    assert.equal(refused.statusCode, 400, `ids=${ids.slice(0, 40)}`)
  }
})
