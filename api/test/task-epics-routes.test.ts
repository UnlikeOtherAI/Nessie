import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { taskHierarchyRefusalSentence } from '@nessie/schemas'
import { listBoardTaskTypes, seedBoardTaskTypes } from '@nessie/team-admin'

import { registerBoardRoutes } from '../src/routes/boards.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { createRouteHarness, type RouteHarness } from './task-activity-route-harness.js'

/**
 * Epics through the routes (docs/standards/ticket-types-and-epics.md): each
 * refusal on the field it belongs beside, in words and with the field in its
 * details; an epic's detail with its progress and a ticket's with its epic;
 * the move that leaves an epic; and the one rule every read keeps — a link is
 * shown only to a reader who may read the epic it names.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Json = { data?: Record<string, unknown> & { tasks?: Record<string, unknown>[] }; error?: Record<string, unknown> }
const body = (response: { body: string }): Json => JSON.parse(response.body) as Json

type Types = { bug: string; feature: string; epic: string }

const withTypes = async (prisma: PrismaClient, h: RouteHarness): Promise<{ main: Types; dev: Types }> => {
  const boards = [h.ids.defaultBoardId, h.ids.devBoardId]
    .map((id) => ({ id, projectId: h.ids.projectId, organizationId: h.ids.organizationId }))
  await prisma.$transaction(async (tx) => {
    for (const board of boards) await seedBoardTaskTypes(tx, board)
  })
  const typesOf = async (boardId: string): Promise<Types> => {
    const types = await listBoardTaskTypes(prisma, boardId)
    const keyed = (key: string) => types.find((type) => type.systemNameKey === key)!.id
    return { bug: keyed('bug'), feature: keyed('feature'), epic: keyed('epic') }
  }
  return { main: await typesOf(h.ids.defaultBoardId), dev: await typesOf(h.ids.devBoardId) }
}

const column = (prisma: PrismaClient, h: RouteHarness, boardId: string, name: string, position: number) =>
  prisma.boardColumn.create({
    data: { boardId, organizationId: h.ids.organizationId, name, category: 'todo', position },
    select: { id: true },
  })

runDatabaseTest('epic writes: refusals on their field, an epic\'s progress, a ticket\'s epic, a move that leaves it', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const { main } = await withTypes(prisma, h)
  const devColumn = await column(prisma, h, h.ids.devBoardId, 'To do', 0)
  await column(prisma, h, h.ids.defaultBoardId, 'To do', 0)
  const create = (payload: object) => h.app.inject({ method: 'POST', url: '/api/v1/tasks', payload })
  const patch = (taskId: string, payload: object) =>
    h.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${taskId}`, payload })
  const detail = async (taskId: string) => body(await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${taskId}` })).data!

  const epicCreated = await create({ title: 'Payments revamp', projectId: h.ids.projectId, typeId: main.epic })
  assert.equal(epicCreated.statusCode, 201, epicCreated.body)
  const epic = body(epicCreated).data!.id as string
  const childCreated = await create({ title: 'Card form', projectId: h.ids.projectId, typeId: main.feature, parentTaskId: epic })
  assert.equal(childCreated.statusCode, 201, childCreated.body)
  const child = body(childCreated).data!.id as string
  assert.equal(body(childCreated).data!.parentTaskId, epic)

  // Each refusal is a 400 on the field it is about, in words, with that field in details.
  const refusal = async (response: Promise<{ statusCode: number; body: string }>, status: number) => {
    const answered = await response
    assert.equal(answered.statusCode, status, answered.body)
    return body(answered).error!
  }
  const notEpic = await refusal(patch(child, { parentTaskId: h.ids.taskId }), 400)
  assert.deepEqual(
    [notEpic.code, notEpic.field, notEpic.message, notEpic.details],
    ['PARENT_NOT_EPIC', 'parentTaskId', taskHierarchyRefusalSentence({ error: 'PARENT_NOT_EPIC' }), { field: 'parentTaskId' }],
  )
  const nested = await refusal(create({ title: 'Nested', projectId: h.ids.projectId, typeId: main.epic, parentTaskId: epic }), 400)
  assert.deepEqual([nested.code, nested.field], ['EPIC_CANNOT_HAVE_PARENT', 'parentTaskId'])
  const holding = await refusal(patch(epic, { typeId: main.bug }), 409)
  assert.deepEqual(
    [holding.code, holding.field, holding.details, holding.message],
    ['EPIC_HAS_CHILDREN', 'typeId', { field: 'typeId', count: 1 },
      'This epic holds 1 ticket, so it must keep an epic type. Take its tickets out of it first.'],
  )
  const sprint = await prisma.iteration.create({
    data: { projectId: h.ids.projectId, organizationId: h.ids.organizationId, name: 'Sprint 1', position: 0 },
  })
  const planned = await refusal(h.app.inject({
    method: 'POST', url: `/api/v1/tasks/${epic}/iteration`, payload: { iterationId: sprint.id },
  }), 400)
  assert.deepEqual([planned.code, planned.field], ['EPIC_NOT_IN_ITERATION', 'iterationId'])

  // An epic's detail counts its tickets; a ticket's names its epic.
  assert.deepEqual((await detail(epic)).progress, { total: 1, done: 0 })
  const childDetail = await detail(child)
  assert.equal(childDetail.parentTaskId, epic)
  assert.deepEqual(
    [(childDetail.parent as Record<string, unknown>).id, (childDetail.parent as Record<string, unknown>).title],
    [epic, 'Payments revamp'],
  )
  assert.equal(childDetail.progress, null)

  // An epic holding a ticket stays on its board, and says so for a move.
  const move = (taskId: string) =>
    h.app.inject({ method: 'POST', url: `/api/v1/tasks/${taskId}/move`, payload: { columnId: devColumn.id } })
  const stays = await refusal(move(epic), 409)
  assert.deepEqual([stays.code, stays.field], ['EPIC_HAS_CHILDREN', 'columnId'])
  assert.match(String(stays.message), /cannot move to another board/)
  // A ticket moved to another board leaves its epic.
  const moved = await move(child)
  assert.equal(moved.statusCode, 200, moved.body)
  assert.deepEqual([body(moved).data!.boardId, body(moved).data!.parentTaskId], [h.ids.devBoardId, null])
  assert.deepEqual((await detail(epic)).progress, { total: 0, done: 0 })
})

/**
 * A run-derived ticket keeps its run's prompt, so a reader outside the run's
 * disclosure basis may not read it — the board-task-disclosure precedent.
 */
const privateRun = async (prisma: PrismaClient, h: RouteHarness) => {
  const suffix = randomUUID().slice(0, 8)
  const team = await prisma.team.create({ data: { name: `epics-${suffix}`, projectId: h.ids.projectId } })
  const base = { organizationId: h.ids.organizationId, projectId: h.ids.projectId, teamId: team.id, type: 'standard' as const }
  const publicRoom = await prisma.channel.create({ data: { ...base, label: `work-${suffix}`, slug: `work-${suffix}`, visibility: 'public' } })
  const privateRoom = await prisma.channel.create({ data: { ...base, label: `deal-${suffix}`, slug: `deal-${suffix}`, visibility: 'private' } })
  const thread = await prisma.thread.create({ data: { channelId: publicRoom.id } })
  const agent = await prisma.agent.create({
    data: { name: `epics-agent-${suffix}`, organizationId: h.ids.organizationId, projectId: h.ids.projectId, teamId: team.id },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'completed', threadId: thread.id } })
  await prisma.runBasisScope.create({
    data: { organizationId: h.ids.organizationId, runId: run.id, scopeId: privateRoom.id, scopeType: 'channel' },
  })
  return { agentId: agent.id, runId: run.id }
}

runDatabaseTest('a link is shown only to a reader who may read its epic: the board read, the detail and the search', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskRoutes, registerBoardRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const { main } = await withTypes(prisma, h)
  const first = await column(prisma, h, h.ids.defaultBoardId, 'To do', 0)
  await prisma.boardColumn.update({ where: { id: first.id }, data: { systemNameKey: 'todo' } })
  const custom = await column(prisma, h, h.ids.defaultBoardId, 'Awaiting dispatch', 1)
  const hidden = await privateRun(prisma, h)
  const ticket = async (title: string, extra: Record<string, unknown>) => (await prisma.task.create({
    data: { organizationId: h.ids.organizationId, projectId: h.ids.projectId, title, status: 'inbox', ...extra },
    select: { id: true },
  })).id
  const secretEpic = await ticket('SECRET-EPIC-CANARY', { typeId: main.epic, runId: hidden.runId, agentId: hidden.agentId })
  const underSecret = await ticket('Under the private epic', { typeId: main.feature, parentTaskId: secretEpic })
  const openEpic = await ticket('Open epic', { typeId: main.epic })
  const openChild = await ticket('Open child', { typeId: main.feature, parentTaskId: openEpic })
  await prisma.taskBoardPlacement.create({
    data: { taskId: openChild, boardId: h.ids.defaultBoardId, columnId: custom.id },
  })
  const secretChild = await ticket('SECRET-CHILD-CANARY', {
    typeId: main.feature, parentTaskId: openEpic, runId: hidden.runId, agentId: hidden.agentId,
  })

  // The board read.
  const board = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/projects/${h.ids.projectId}/boards/${h.ids.defaultBoardId}/tasks` })
  assert.equal(board.statusCode, 200, board.body)
  assert.ok(!board.body.includes('SECRET-'), 'a private epic or ticket reached the board read')
  const read = body(board).data as unknown as {
    tasks: { id: string; parentTaskId: string | null }[]
    epics: { id: string; progress: { total: number; done: number } }[]
  }
  const cards = new Map(read.tasks.map((task) => [task.id, task.parentTaskId]))
  assert.deepEqual([cards.get(underSecret), cards.get(openChild), cards.has(secretChild)], [null, openEpic, false])
  assert.deepEqual(read.epics.map((epic) => [epic.id, epic.progress]), [[openEpic, { total: 1, done: 0 }]])

  // The detail.
  const detail = body(await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${underSecret}` })).data!
  assert.deepEqual([detail.parentTaskId, detail.parent], [null, null])
  assert.deepEqual(body(await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${openEpic}` })).data!.progress,
    { total: 1, done: 0 })
  assert.equal((await h.app.inject({ method: 'GET', url: `/api/v1/tasks/${secretEpic}` })).statusCode, 404)
  // A write naming the private epic is told it does not exist.
  const named = await h.app.inject({ method: 'PATCH', url: `/api/v1/tasks/${openChild}`, payload: { parentTaskId: secretEpic } })
  assert.deepEqual([named.statusCode, body(named).error!.code], [400, 'PARENT_NOT_FOUND'])

  // The search: a result's link, and an epic's tickets.
  const search = async (query: string) => {
    const response = await h.app.inject({ method: 'GET', url: `/api/v1/tasks/search?${query}` })
    assert.equal(response.statusCode, 200, response.body)
    assert.ok(!response.body.includes('SECRET-'), `a private ticket reached the search (${query})`)
    return (body(response).data as unknown as {
      id: string; parentTaskId: string | null; columnName?: string | null; columnSystemNameKey?: string | null
    }[])
  }
  const found = await search('query=Under%20the%20private')
  assert.deepEqual(found.map((task) => [task.id, task.parentTaskId]), [[underSecret, null]])
  assert.equal(found[0]?.columnName, undefined, 'ordinary searches do not need placement')
  const placed = await search('query=Open&includeColumn=true')
  const placement = (id: string) => {
    const row = placed.find(task => task.id === id)
    return [row?.columnName, row?.columnSystemNameKey]
  }
  assert.deepEqual(placement(openEpic), ['To do', 'todo'])
  assert.deepEqual(placement(openChild), ['Awaiting dispatch', null], 'a pin overrides the default inbox column')
  const onlyPresentation = await h.app.inject({ method: 'GET', url: '/api/v1/tasks/search?includeColumn=true' })
  assert.equal(onlyPresentation.statusCode, 400)
  assert.deepEqual((await search(`parentTaskId=${secretEpic}`)), [])
  assert.deepEqual((await search(`parentTaskId=${openEpic}`)).map((task) => task.id), [openChild])
  assert.deepEqual((await search('isEpic=true')).map((task) => task.id), [openEpic])
  assert.deepEqual((await search(`query=child&isEpic=false&boardId=${h.ids.defaultBoardId}`)).map((task) => task.id), [openChild])
  const untyped = (await search('typeId=none')).map((task) => task.id)
  assert.deepEqual(untyped, [h.ids.taskId])

  // The global search box's own request is unchanged; text and filters always combine (the old semantic
  // mode is gone, and a stale `mode` is ignored rather than answered unfiltered); a search names something.
  assert.deepEqual((await search('query=Open%20epic&limit=5')).map((task) => task.id), [openEpic])
  assert.deepEqual((await search('query=epic&mode=semantic&isEpic=true')).map((task) => task.id), [openEpic])
  assert.equal((await h.app.inject({ method: 'GET', url: '/api/v1/tasks/search' })).statusCode, 400)
})
