import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { registerTaskRoutes } from '../src/sections/tasks/routes/tasks.js'
import { registerTaskTypeRoutes } from '../src/sections/tasks/routes/task-types.js'
import { createRouteHarness, type RouteHarness } from './task-activity-route-harness.js'

/**
 * A board's ticket types through the routes (docs/standards/ticket-types-and-
 * epics.md): the board gate on the type routes, the ticket gate on setting a
 * ticket's type, the refusals with the body key they belong beside, and the
 * `board.updated` every type write publishes, ids only.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Json = { data?: Record<string, unknown> & { types?: Record<string, unknown>[] }; error?: Record<string, unknown> }

const body = (response: { body: string }): Json => JSON.parse(response.body) as Json

const typesPath = (h: RouteHarness, boardId: string) => `/api/v1/tasks/projects/${h.ids.projectId}/boards/${boardId}/types`

runDatabaseTest('type routes: members manage a board\'s types, a clash returns the existing type, delete names its replacement', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskTypeRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const base = typesPath(h, h.ids.defaultBoardId)
  const devBase = typesPath(h, h.ids.devBoardId)
  const post = (url: string, payload: object) => h.app.inject({ method: 'POST', url, payload })

  const created = await post(base, { name: 'Bug', icon: 'bug', color: '#ef4444' })
  assert.equal(created.statusCode, 201, created.body)
  const bug = body(created).data!
  assert.deepEqual([bug.name, bug.role, bug.color, bug.systemNameKey, bug.boardId, bug.position, bug.taskCount],
    ['Bug', 'standard', '#ef4444', null, h.ids.defaultBoardId, 0, 0])
  const feature = body(await post(base, { name: 'Feature', icon: 'feature' })).data!
  // The same name is free on another board.
  const devBug = body(await post(devBase, { name: 'Bug', icon: 'bug' })).data!
  assert.equal(devBug.boardId, h.ids.devBoardId)

  // What a type is, is chosen once, when it is made; a door that names no
  // role makes a standard ticket.
  const initiative = await post(devBase, { name: 'Initiative', icon: 'epic', role: 'epic' })
  assert.equal(initiative.statusCode, 201, initiative.body)
  assert.equal(body(initiative).data!.role, 'epic')
  assert.equal((await post(base, { name: 'Saga', icon: 'epic', role: 'saga' })).statusCode, 400, 'a role is one of the two')
  assert.equal((await post(base, { name: 'Oddity', icon: 'unicorn' })).statusCode, 400, 'the marks are a closed set')
  assert.equal((await post(base, { name: 'x'.repeat(41), icon: 'task' })).statusCode, 400)

  const clash = await post(base, { name: ' BUG ', icon: 'task' })
  assert.equal(clash.statusCode, 409)
  assert.equal(body(clash).error!.code, 'TYPE_NAME_TAKEN')
  assert.equal(body(clash).error!.field, 'name')
  assert.equal((body(clash).error!.details as { type: { id: string } }).type.id, bug.id)

  const patch = (url: string, payload: object) => h.app.inject({ method: 'PATCH', url, payload })
  const renamed = await patch(`${base}/${bug.id}`, { name: 'Defect', icon: 'risk' })
  assert.equal(renamed.statusCode, 200, renamed.body)
  assert.deepEqual([body(renamed).data!.name, body(renamed).data!.icon], ['Defect', 'risk'])
  assert.equal((await patch(`${base}/${bug.id}`, { role: 'epic' })).statusCode, 400, 'a role change is an unknown key')
  assert.equal((await patch(`${devBase}/${bug.id}`, { name: 'Nope' })).statusCode, 404, 'another board\'s type')
  const reordered = await patch(`${base}/${feature.id}`, { position: 0 })
  assert.equal(reordered.statusCode, 200, reordered.body)
  const listed = await h.app.inject({ method: 'GET', url: base })
  assert.deepEqual(body(listed).data!.types!.map((type) => type.name), ['Feature', 'Defect'])

  // A board of no one's, and somebody outside the project.
  const stray = typesPath(h, '00000000-0000-4000-8000-000000000000')
  assert.equal(body(await h.app.inject({ method: 'GET', url: stray })).error!.code, 'BOARD_NOT_FOUND')
  h.as(h.ids.outsiderId)
  assert.equal((await h.app.inject({ method: 'GET', url: base })).statusCode, 404)
  assert.equal((await post(base, { name: 'Sneaky', icon: 'task' })).statusCode, 404)
  h.as(h.ids.memberId)

  // Delete is a choice: the replacement key is required, and must be this board's.
  await prisma.task.update({ where: { id: h.ids.taskId }, data: { typeId: bug.id as string } })
  const deletePath = `${base}/${bug.id}/delete`
  assert.equal((await post(deletePath, {})).statusCode, 400)
  const wrong = await post(deletePath, { replacementTypeId: devBug.id })
  assert.equal(wrong.statusCode, 400)
  assert.deepEqual([body(wrong).error!.code, body(wrong).error!.field], ['TYPE_REPLACEMENT_INVALID', 'replacementTypeId'])
  const deleted = await post(deletePath, { replacementTypeId: feature.id })
  assert.equal(deleted.statusCode, 200, deleted.body)
  assert.deepEqual(body(deleted).data, { ok: true, ticketCount: 1 })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: h.ids.taskId } })).typeId, feature.id)
  assert.equal(body(await post(deletePath, { replacementTypeId: null })).error!.code, 'TYPE_NOT_FOUND')

  // An archived board's vocabulary is read-only.
  await prisma.board.update({ where: { id: h.ids.devBoardId }, data: { archivedAt: new Date() } })
  const archived = await post(devBase, { name: 'Late', icon: 'task' })
  assert.equal(archived.statusCode, 409)
  assert.equal(body(archived).error!.code, 'BOARD_ARCHIVED')

  assert.deepEqual(
    [...new Set(h.published.map((event) => event.event))],
    ['board.updated'],
    'every type write repaints the cards',
  )
  // create ×4, rename, reorder, delete — and nothing for the refusals.
  assert.equal(h.published.length, 7)
  assert.deepEqual(h.published[0]?.data, { projectId: h.ids.projectId }, 'ids only: no type name rides the frame')
})

runDatabaseTest('a ticket takes a type of its own board through the task routes, and keeps it by name when it moves', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskTypeRoutes, registerTaskRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const bug = body(await h.app.inject({
    method: 'POST', url: typesPath(h, h.ids.defaultBoardId), payload: { name: 'Bug', icon: 'bug', color: '#ef4444' },
  })).data!
  const devBug = body(await h.app.inject({
    method: 'POST', url: typesPath(h, h.ids.devBoardId), payload: { name: 'Bug', icon: 'bug' },
  })).data!
  h.published.length = 0

  const patched = await h.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${h.ids.taskId}`, payload: { typeId: bug.id } })
  assert.equal(patched.statusCode, 200, patched.body)
  assert.deepEqual(body(patched).data!.type, {
    id: bug.id, name: 'Bug', systemNameKey: null, role: 'standard', color: '#ef4444', icon: 'bug',
  })
  assert.deepEqual(h.published, [{ event: 'task.updated', data: { taskId: h.ids.taskId, status: 'inbox' } }])
  const [changed] = await prisma.taskEvent.findMany({ where: { taskId: h.ids.taskId, eventType: 'type_changed' } })
  assert.deepEqual(changed?.payload, { by: h.ids.memberId, origin: { kind: 'system' }, from: null, to: bug.id })

  // Another board's type — or one from nowhere — is a 400 on the field.
  for (const typeId of [devBug.id, '00000000-0000-4000-8000-000000000000']) {
    const refused = await h.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${h.ids.taskId}`, payload: { typeId } })
    assert.equal(refused.statusCode, 400)
    const error = body(refused).error!
    assert.deepEqual([error.code, error.field, (error.details as { typeId: string }).typeId],
      ['TYPE_NOT_ON_BOARD', 'typeId', typeId])
  }
  const cleared = await h.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${h.ids.taskId}`, payload: { typeId: null } })
  assert.equal(body(cleared).data!.type, null)

  // Create validates against the board the ticket lands on.
  const create = (payload: object) => h.app.inject({ method: 'POST', url: '/api/v1/tasks', payload })
  const typed = await create({ title: 'Typed', projectId: h.ids.projectId, typeId: bug.id })
  assert.equal(typed.statusCode, 201, typed.body)
  assert.equal((body(typed).data!.type as { id: string }).id, bug.id)
  const offBoard = await create({ title: 'Off board', projectId: h.ids.projectId, typeId: devBug.id })
  assert.equal(body(offBoard).error!.code, 'TYPE_NOT_ON_BOARD')
  const onDev = await create({ title: 'On Dev', projectId: h.ids.projectId, boardId: h.ids.devBoardId, typeId: devBug.id })
  assert.equal(onDev.statusCode, 201, onDev.body)

  // Moved to another board's column, the ticket keeps its type by name.
  const devColumn = await prisma.boardColumn.create({
    data: { boardId: h.ids.devBoardId, organizationId: h.ids.organizationId, name: 'To do', category: 'todo', position: 0 },
  })
  const moved = await h.app.inject({
    method: 'POST', url: `/api/v1/tasks/${(body(typed).data!.id as string)}/move`, payload: { columnId: devColumn.id },
  })
  assert.equal(moved.statusCode, 200, moved.body)
  assert.equal((body(moved).data!.type as { id: string }).id, devBug.id)
  assert.equal(body(moved).data!.boardId, h.ids.devBoardId)
})
