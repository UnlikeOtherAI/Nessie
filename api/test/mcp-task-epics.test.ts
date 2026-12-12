import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, taskHierarchyRefusalSentence } from '@nessie/schemas'
import { createLivePersonDisplayResolver, listBoardTaskTypes, seedBoardTaskTypes } from '@nessie/team-admin'

import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { getTask } from '../src/services/tasks.js'

// Epics through the MCP server, against a real database: an epic type made
// with its role, a task created into an epic and taken out of it, each
// refusal in the words the Personal Assistant's tools use, the board read's
// `epics`, a task's `parent` and an epic's `progress`, and the move that
// leaves an epic (docs/standards/ticket-types-and-epics.md).
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

type Seed = { organizationId: string; projectId: string; boardId: string; devColumnId: string; userId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `epics ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Epics', organizationId: org.id } })
  const user = await prisma.user.create({ data: { displayName: 'Owner', email: `epics-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'owner', userId: user.id } })
  const board = await prisma.board.create({
    data: { name: 'Delivery', organizationId: org.id, position: 0, projectId: project.id, isDefault: true },
    select: { id: true, projectId: true, organizationId: true },
  })
  const dev = await prisma.board.create({
    data: { name: 'Dev', organizationId: org.id, position: 1, projectId: project.id },
    select: { id: true, projectId: true, organizationId: true },
  })
  await prisma.boardColumn.create({
    data: { boardId: board.id, organizationId: org.id, name: 'To do', category: 'todo', position: 0 },
  })
  const devColumn = await prisma.boardColumn.create({
    data: { boardId: dev.id, organizationId: org.id, name: 'To do', category: 'todo', position: 0 },
  })
  await prisma.$transaction(async (tx) => {
    await seedBoardTaskTypes(tx, board)
    await seedBoardTaskTypes(tx, dev)
  })
  return {
    organizationId: org.id, projectId: project.id, boardId: board.id, devColumnId: devColumn.id, userId: user.id,
  }
}

const contextFor = (prisma: PrismaClient, s: Seed, hidden: Set<string>): McpToolContext => ({
  actorContext: AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId },
  }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-task-epics-encryption-root' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  // The caller's own read gate: a task it may not read is no task to it.
  getTask: async (taskId) => (hidden.has(taskId)
    ? null
    : getTask(prisma, taskId, s.organizationId, undefined, s.userId, undefined,
      createLivePersonDisplayResolver()) as never),
  isProjectAccessibleToActor: async () => true,
  knowledge: null,
  prisma,
  realtime: { publishWs: async () => ({}) as never },
  scopes: ['boards_read', 'boards_write'],
})

runDatabaseTest('an agent builds an epic, fills it, reads it back and moves a task out of it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const hidden = new Set<string>()
    const context = contextFor(prisma, s, hidden)
    const run = (name: string, input: Record<string, unknown>) =>
      tool(name).run(context, input) as Promise<Record<string, unknown>>
    const types = await listBoardTaskTypes(prisma, s.boardId)
    const typeKeyed = (key: string) => types.find((type) => type.systemNameKey === key)!.id

    // What a type is, is chosen when it is made.
    const initiative = await run('nessie_task_type_write', {
      action: 'create', projectId: s.projectId, name: 'Initiative', icon: 'epic', role: 'epic',
    })
    assert.equal((initiative.type as { role: string }).role, 'epic', JSON.stringify(initiative))

    const created = (input: Record<string, unknown>) => run('nessie_task_create', { projectId: s.projectId, ...input })
      .then((result) => result.task as Record<string, unknown>)
    const epic = await created({ title: 'Payments revamp', typeId: typeKeyed('epic') })
    const child = await created({ title: 'Card form', typeId: typeKeyed('feature'), parentTaskId: epic.id })
    assert.equal(child.parentTaskId, epic.id)
    const sibling = await created({ title: 'Refunds', typeId: typeKeyed('feature') })

    // Refusals come back as the sentence, never a code alone.
    const refused = await run('nessie_task_update', { taskId: sibling.id, parentTaskId: child.id })
    assert.deepEqual(refused, {
      code: 'PARENT_NOT_EPIC', error: taskHierarchyRefusalSentence({ error: 'PARENT_NOT_EPIC' }), retryable: false,
    })
    const holding = await run('nessie_task_update', { taskId: epic.id, typeId: typeKeyed('bug') })
    assert.equal(holding.code, 'EPIC_HAS_CHILDREN')
    assert.equal(holding.error, 'This epic holds 1 ticket, so it must keep an epic type. Take its tickets out of it first.')
    // An epic the caller may not read is not found, whatever it is.
    hidden.add(epic.id as string)
    assert.equal((await run('nessie_task_update', { taskId: sibling.id, parentTaskId: epic.id })).code, 'PARENT_NOT_FOUND')
    hidden.clear()
    const joined = await run('nessie_task_update', { taskId: sibling.id, parentTaskId: epic.id })
    assert.equal((joined.task as Record<string, unknown>).parentTaskId, epic.id)

    // The board read's epics, and a task's own epic and progress.
    const board = await run('nessie_board_get', { projectId: s.projectId, boardId: s.boardId }) as {
      epics: { id: string; progress: { total: number; done: number } }[]
    }
    assert.deepEqual(board.epics.map((entry) => [entry.id, entry.progress]), [[epic.id, { total: 2, done: 0 }]])
    const readEpic = (await run('nessie_task_get', { taskId: epic.id })).task as Record<string, unknown>
    assert.deepEqual([readEpic.progress, readEpic.parent], [{ total: 2, done: 0 }, null])
    const readChild = (await run('nessie_task_get', { taskId: child.id })).task as Record<string, unknown>
    assert.deepEqual([(readChild.parent as { id: string }).id, readChild.progress], [epic.id, null])

    // Out of the epic, by update and by a move to another board.
    const left = await run('nessie_task_update', { taskId: sibling.id, parentTaskId: null })
    assert.equal((left.task as Record<string, unknown>).parentTaskId, null)
    const stays = await run('nessie_task_move', { taskId: epic.id, columnId: s.devColumnId })
    assert.equal(stays.code, 'EPIC_HAS_CHILDREN')
    assert.match(String(stays.error), /cannot move to another board/)
    const moved = await run('nessie_task_move', { taskId: child.id, columnId: s.devColumnId })
    assert.equal((moved.task as Record<string, unknown>).parentTaskId, null)
    assert.equal(moved.note, 'The task left its epic, which stays on its own board.')
  } finally {
    await prisma.organization.delete({ where: { id: s.organizationId } })
    await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
    await prisma.$disconnect()
  }
})
