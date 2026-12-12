import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver, seedBoardTaskTypes } from '@nessie/team-admin'

import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { getTask } from '../src/services/tasks.js'

// A board's ticket types through the MCP server, against a real database: the
// scope gate, `boardId` reaching the shared functions (absent ⇒ the default
// board, or every board for a list), the name clash that hands back the type
// to use, the required replacement on delete, `typeId` round-tripping on a
// task with its board refusal said in words, and the repaint every change
// publishes (docs/standards/ticket-types-and-epics.md).
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

test('every type tool refuses without its scope', async () => {
  const cases: Array<[string, 'boards_read' | 'boards_write']> = [
    ['nessie_task_type_list', 'boards_read'],
    ['nessie_task_type_write', 'boards_write'],
  ]
  for (const [name, required] of cases) {
    for (const scopes of [[], required === 'boards_write' ? ['boards_read'] : ['boards_write']]) {
      await assert.rejects(
        () => tool(name).run({ scopes } as never, { projectId: randomUUID() }),
        (error: unknown) => {
          assert.ok(error instanceof McpScopeError, `${name} did not check its scope first`)
          assert.equal(error.required, required)
          return true
        },
      )
    }
  }
})

type Seed = { organizationId: string; projectId: string; boardId: string; devBoardId: string; userId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `tt ${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'Typed', organizationId: org.id } })
  // The project's team: board repaints go to it.
  const team = await prisma.team.create({ data: { name: `typed team ${randomUUID()}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const user = await prisma.user.create({ data: { displayName: 'Owner', email: `tt-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'owner', userId: user.id } })
  const board = await prisma.board.create({
    data: { name: 'Delivery', organizationId: org.id, position: 0, projectId: project.id, isDefault: true },
    select: { id: true, projectId: true, organizationId: true },
  })
  const dev = await prisma.board.create({
    data: { name: 'Dev', organizationId: org.id, position: 1, projectId: project.id },
    select: { id: true, projectId: true, organizationId: true },
  })
  await prisma.$transaction(async (tx) => {
    await seedBoardTaskTypes(tx, board)
    await seedBoardTaskTypes(tx, dev)
  })
  return { organizationId: org.id, projectId: project.id, boardId: board.id, devBoardId: dev.id, userId: user.id }
}

type Published = { event: string; data: Record<string, unknown> }

const contextFor = (prisma: PrismaClient, s: Seed, published: Published[]): McpToolContext => ({
  actorContext: AuthorizedActionContextSchema.parse({
    actionContext: { requestId: randomUUID() },
    actor: { actorId: s.userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: s.organizationId, projectId: s.projectId },
  }),
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-task-types-encryption-root' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  getTask: async (taskId) => getTask(prisma, taskId, s.organizationId, undefined, s.userId, undefined,
    createLivePersonDisplayResolver()) as never,
  isProjectAccessibleToActor: async () => true,
  knowledge: null,
  prisma,
  realtime: {
    publishWs: async (_scopes, input) => {
      published.push({ event: input.event, data: input.data as Record<string, unknown> })
      return {} as never
    },
  },
  scopes: ['boards_read', 'boards_write'],
})

const cleanup = async (prisma: PrismaClient, s: Seed): Promise<void> => {
  await prisma.organization.delete({ where: { id: s.organizationId } })
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
}

type TypeResult = { id: string; name: string; boardId: string; role: string; position: number }

runDatabaseTest('an agent manages a board\'s types and sets one on a task', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  try {
    const published: Published[] = []
    const context = contextFor(prisma, s, published)
    const run = (name: string, input: Record<string, unknown>) =>
      tool(name).run(context, input) as Promise<Record<string, unknown>>

    // Without a board: every active board's, each naming its board.
    const everything = (await run('nessie_task_type_list', { projectId: s.projectId })).types as TypeResult[]
    assert.deepEqual(everything.map((type) => [type.boardId === s.boardId ? 'Delivery' : 'Dev', type.name, type.role]), [
      ['Delivery', 'Bug', 'standard'], ['Delivery', 'Feature', 'standard'], ['Delivery', 'Epic', 'epic'],
      ['Dev', 'Bug', 'standard'], ['Dev', 'Feature', 'standard'], ['Dev', 'Epic', 'epic'],
    ])

    // A create with no board lands on the default one, after its types.
    const created = await run('nessie_task_type_write', { action: 'create', projectId: s.projectId, name: 'Chore', icon: 'chore', color: '#A16207' })
    const chore = created.type as TypeResult & { color: string }
    assert.deepEqual([chore.boardId, chore.position, chore.role, chore.color], [s.boardId, 3, 'standard', '#a16207'])
    const taken = await run('nessie_task_type_write', { action: 'create', projectId: s.projectId, name: ' bug ', icon: 'bug' })
    assert.equal(taken.code, 'TYPE_NAME_TAKEN')
    assert.equal((taken.type as TypeResult).name, 'Bug', 'the clash hands back the type to use')

    const renamed = await run('nessie_task_type_write', { action: 'update', projectId: s.projectId, typeId: chore.id, name: 'Maintenance', position: 0 })
    assert.equal((renamed.type as TypeResult).name, 'Maintenance')
    const delivery = (await run('nessie_task_type_list', { projectId: s.projectId, boardId: s.boardId })).types as TypeResult[]
    assert.deepEqual(delivery.map((type) => type.name), ['Maintenance', 'Bug', 'Feature', 'Epic'])
    assert.deepEqual(await run('nessie_task_type_write', { action: 'update', projectId: s.projectId, typeId: chore.id }), {
      error: 'Provide a name, color, icon or position to change.',
    })

    // typeId round-trips on a task, and another board's type is refused in words.
    const bug = delivery.find((type) => type.name === 'Bug')!
    const devBug = everything.find((type) => type.boardId === s.devBoardId && type.name === 'Bug')!
    const task = (await run('nessie_task_create', { projectId: s.projectId, title: 'Typed by an agent', typeId: bug.id }))
      .task as { id: string; type: TypeResult }
    assert.equal(task.type.id, bug.id)
    const refused = await run('nessie_task_update', { taskId: task.id, typeId: devBug.id })
    assert.equal(refused.code, 'TYPE_NOT_ON_BOARD')
    assert.match(String(refused.error), /not one of this task's board's types/)
    const cleared = await run('nessie_task_update', { taskId: task.id, typeId: null })
    assert.equal((cleared.task as { type: unknown }).type, null)
    await run('nessie_task_update', { taskId: task.id, typeId: bug.id })

    // The board read carries the board's types and no tickets; a ticket's type is read on the ticket.
    const board = await run('nessie_board_get', { projectId: s.projectId, boardId: s.boardId })
    assert.deepEqual((board.types as TypeResult[]).map((type) => type.name), ['Maintenance', 'Bug', 'Feature', 'Epic'])
    assert.equal('tasks' in board, false, 'the board answer lists no tickets')
    assert.equal(((await run('nessie_task_get', { taskId: task.id })).task as { type: TypeResult }).type.name, 'Bug')

    // Delete names its replacement: required, and of the same board.
    assert.deepEqual(
      await run('nessie_task_type_write', { action: 'delete', projectId: s.projectId, typeId: bug.id }),
      { error: 'Name replacementTypeId: another type of the same board, or null for no type.' },
    )
    const wrong = await run('nessie_task_type_write', { action: 'delete', projectId: s.projectId, typeId: bug.id, replacementTypeId: devBug.id })
    assert.equal(wrong.code, 'TYPE_REPLACEMENT_INVALID')
    const feature = delivery.find((type) => type.name === 'Feature')!
    assert.deepEqual(
      await run('nessie_task_type_write', { action: 'delete', projectId: s.projectId, typeId: bug.id, replacementTypeId: feature.id }),
      { deleted: true, retypedTasks: 1 },
    )
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).typeId, feature.id)
    assert.equal((await run('nessie_task_type_write', {
      action: 'delete', projectId: s.projectId, typeId: bug.id, replacementTypeId: null,
    })).code, 'TYPE_NOT_FOUND')

    // create, update, delete each repaint; the reads and refusals do not.
    assert.deepEqual(published.filter((entry) => entry.event === 'board.updated').length, 3)
    assert.deepEqual(published.find((entry) => entry.event === 'board.updated')?.data, { projectId: s.projectId })
  } finally {
    await cleanup(prisma, s)
    await prisma.$disconnect()
  }
})
