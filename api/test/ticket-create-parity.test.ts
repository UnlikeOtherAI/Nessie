import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { normalizeObjectSchema } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import {
  CREATE_TICKET_SURFACE_DIFFERENCES, CreateTicketInputSchema, createTicketFieldsFor, createTicketWireFields,
  type CreateTicketSurface, type CreateTicketWireField,
} from '@nessie/schemas'
import { seedBoardTaskTypes } from '@nessie/team-admin'
import ts from 'typescript'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'

import * as taskContract from '../src/contracts/tasks-board.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { connectFullRegistry } from './mcp-full-registry-fixture.js'
import { createRouteHarness, type RouteHarness } from './task-activity-route-harness.js'

// The doors of "create a ticket" against their one input schema
// (packages/schemas/src/task-create.ts). Three take the arguments —
// `POST /api/v1/tasks`, the Personal Assistant's `ticket_create` and the paired
// `nessie_task_create` — and each used to spell them out by hand. This file
// reads what each door really offers and fails when they drift apart (TK-V1),
// when a door's words name an argument that door does not offer (TK-V6), when
// a hand-written schema returns (TK-V8) and, against a database, when the
// route and MCP do not do the same thing with the same arguments (TK-V4) or
// read the target before they have settled the caller (TK-V5).
// docs/plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md

const repoRoot = resolve(import.meta.dirname, '../..')
const SURFACES: readonly CreateTicketSurface[] = ['route', 'builtin', 'mcp']
const builtin = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === 'ticket_create')!
const mcp = nessieMcpTools().find((tool) => tool.name === 'nessie_task_create')!
assert.ok(builtin && mcp)

/** The argument names a door offers, read from the door and not from the schema it is made from. */
const offeredBy = (surface: CreateTicketSurface): string[] => surface === 'route'
  ? Object.keys(CreateTicketInputSchema.innerType().innerType().shape)
  : Object.keys((surface === 'builtin' ? builtin.parameters.properties : mcp.inputSchema) as Record<string, unknown>)

/** A JSON Schema without its words, so only what it says about the fields is compared. */
const unworded = (schema: unknown): unknown =>
  JSON.parse(JSON.stringify(schema, (key, value: unknown) => (key === 'description' ? undefined : value)))

test('TK-V1: every argument of creating a ticket is on every door, or on one that says why not', () => {
  // The fields the case names, by the names the verb knows them under.
  const named: Record<string, readonly string[]> = {
    title: ['title'], purpose: ['purpose'], detail: ['detail'], project: ['projectId'], board: ['boardId'],
    parent: ['parentTaskId', 'parentTicketId'], 'assignee (person or agent)': ['assigneeUserId', 'assigneeAgentId'],
    type: ['typeId'], labels: ['labelIds'], priority: ['priority'], iteration: ['iterationId'],
  }
  for (const field of Object.values(named).flat()) assert.ok(field in createTicketWireFields, field)

  // A field on one door only is the defect. Each is on every door except the
  // doors that declare, with a reason, that they do not offer it.
  for (const field of Object.keys(createTicketWireFields)) {
    const on = SURFACES.filter((surface) => offeredBy(surface).includes(field))
    const declaredOut = SURFACES.filter((surface) =>
      CREATE_TICKET_SURFACE_DIFFERENCES[surface].notOffered?.includes(field as CreateTicketWireField))
    assert.deepEqual([...on].sort(), SURFACES.filter((surface) => !declaredOut.includes(surface)).sort(),
      `${field} is on one door only`)
  }
  // The one declared difference: MCP has no upload, so it does not offer attachmentIds.
  assert.deepEqual(SURFACES.flatMap((surface) =>
    (CREATE_TICKET_SURFACE_DIFFERENCES[surface].notOffered ?? []).map((name) => `${surface}:${name}`)), ['mcp:attachmentIds'])

  // Custom field values and the starting column are not arguments of the verb
  // on any door. The first door to grow one fails here.
  for (const notAnArgument of ['fieldValues', 'columnId']) {
    assert.deepEqual(SURFACES.filter((surface) => offeredBy(surface).includes(notAnArgument)), [], notAnArgument)
    assert.ok(!(notAnArgument in CreateTicketInputSchema.parse({ title: 'x', [notAnArgument]: {} })))
  }
})

test('no door offers a name that is not an argument', () => {
  for (const surface of SURFACES) {
    const { notOffered = [] } = CREATE_TICKET_SURFACE_DIFFERENCES[surface]
    assert.deepEqual(offeredBy(surface).sort(),
      Object.keys(createTicketWireFields).filter((name) => !notOffered.includes(name as CreateTicketWireField)).sort(),
      surface)
  }
})

test('TK-V8: what each door offers is the one schema converted, so a copy that drifted cannot pass', async (t) => {
  // The route parses the schema itself: the contract hands the route the very object.
  assert.equal(taskContract.CreateTicketInputSchema, CreateTicketInputSchema)
  assert.ok(!('CreateTaskBodySchema' in taskContract), 'the route\'s hand-written body schema stays deleted')

  // The builtin's parameters are its wire shape through the converter its definition uses.
  const builtinShape = zodToJsonSchema(z.object(createTicketFieldsFor('builtin')), { $refStrategy: 'none' }) as {
    properties: unknown; required?: string[]
  }
  assert.deepEqual(unworded(builtin.parameters), unworded({ type: 'object', properties: builtinShape.properties, required: builtinShape.required }))
  assert.deepEqual(builtin.parameters.required, ['title'])
  for (const [name, property] of Object.entries(builtin.parameters.properties)) {
    assert.ok(property && typeof property === 'object' && 'type' in property, `${name} has a type a model can read`)
  }

  // What a paired program is told, read through the real server: its wire shape as the SDK converts it.
  const registry = await connectFullRegistry({ teams: 1 })
  t.after(() => registry.close())
  const described = await registry.call('nessie_tool_section_get', { tools: ['nessie_task_create'] })
  const listed = (described.payload.tools as { name: string; inputSchema: unknown }[]).find((tool) => tool.name === 'nessie_task_create')!
  const { properties, required, ...rest } = listed.inputSchema as Record<string, unknown>
  const offered = Object.fromEntries(
    Object.entries(properties as Record<string, unknown>).filter(([name]) => name !== 'teamId'))
  const expected = toJsonSchemaCompat(normalizeObjectSchema(createTicketFieldsFor('mcp')),
    { strictUnions: true, pipeStrategy: 'input' }) as Record<string, unknown>
  assert.deepEqual(unworded({ type: rest.type, properties: offered }), unworded({ type: 'object', properties: expected.properties }))
  assert.deepEqual([...(required as string[])].sort(), [...(expected.required as string[])].sort())
  assert.deepEqual([...(required as string[])].sort(), ['projectId', 'title'])
})

test('TK-V6: each door\'s words name only arguments that door offers', () => {
  // A lower-case camel-case word in prose is read as a reference to an argument.
  // A path's placeholder (`/api/attachments/<attachmentId>`) is not one.
  const references = (text: string) => [...text.replace(/<[^>]+>/g, '').matchAll(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g)]
    .map((match) => match[0])
  const wordsOf = (door: string, offered: string[], texts: string[]) => {
    for (const text of texts) {
      for (const name of references(text)) {
        assert.ok(offered.includes(name), `${door} describes ${name}, which is not one of its arguments`)
      }
    }
    return texts.flatMap(references)
  }
  const builtinWords = wordsOf('ticket_create', offeredBy('builtin'), [builtin.description,
    ...Object.values(builtin.parameters.properties).map((property) => (property as { description?: string }).description ?? '')])
  const mcpWords = wordsOf('nessie_task_create', offeredBy('mcp'), [mcp.description,
    ...Object.values(mcp.inputSchema).map((field) => field.description ?? '')])

  // The check has something to check: each door does name its arguments in words.
  for (const name of ['boardId', 'typeId', 'parentTicketId', 'storyPoints', 'ownerUserId', 'iterationId', 'attachmentIds', 'parentTaskId']) {
    assert.ok(builtinWords.includes(name), `ticket_create names ${name}`)
  }
  for (const name of ['labelIds', 'typeId', 'parentTaskId', 'parentTicketId', 'assigneeUserId', 'assigneeAgentId']) {
    assert.ok(mcpWords.includes(name), `nessie_task_create names ${name}`)
  }
  // A word for a field a door does not offer is refused when that door's schema is built.
  assert.throws(() => createTicketFieldsFor('mcp', { attachmentIds: 'files' }), /mcp does not offer attachmentIds/)
})

test('TK-V8: the hand-written schemas stay deleted', () => {
  const sourceOf = (path: string) =>
    ts.createSourceFile(path, readFileSync(resolve(repoRoot, path), 'utf8'), ts.ScriptTarget.Latest, true)
  /** `property`'s initializer in the object literal that has `key: 'value'`. */
  const propertyOf = (file: ts.SourceFile, key: string, value: string, property: string): ts.Expression | undefined => {
    let found: ts.Expression | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isObjectLiteralExpression(node)) {
        let matches = false
        let initializer: ts.Expression | undefined
        for (const member of node.properties) {
          if (!ts.isPropertyAssignment(member) || !ts.isIdentifier(member.name)) continue
          if (member.name.text === key && ts.isStringLiteral(member.initializer)
            && member.initializer.text === value) matches = true
          if (member.name.text === property) initializer = member.initializer
        }
        if (matches && initializer) found = initializer
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
    return found
  }
  const declared = (file: ts.SourceFile): string[] => {
    const names: string[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) names.push(node.name.text)
      ts.forEachChild(node, visit)
    }
    visit(file)
    return names
  }

  const parameters = propertyOf(sourceOf('packages/runtime/src/builtin-ticket-tools.ts'), 'id', 'ticket_create', 'parameters')
  assert.ok(parameters && ts.isCallExpression(parameters),
    'ticket_create\'s parameters are generated with parametersOf(createTicketFieldsFor(…)), never an object literal')
  const inputSchema = propertyOf(sourceOf('api/src/mcp/tools/boards.ts'), 'name', 'nessie_task_create', 'inputSchema')
  assert.ok(inputSchema && ts.isIdentifier(inputSchema),
    'nessie_task_create\'s inputSchema is a generated shape, never an object literal')
  const workerFile = sourceOf('worker/src/run/pa-tools/tickets.ts')
  assert.ok(!declared(workerFile).includes('CreateInput'), 'the worker\'s handler has no schema of its own')
  const handler = readFileSync(resolve(repoRoot, 'worker/src/run/pa-tools/tickets.ts'), 'utf8')
  assert.match(handler.slice(handler.indexOf('export const runTicketCreateTool'), handler.indexOf('const UpdateInput')),
    /CreateTicketInputSchema\.parse\(input\)/)
  assert.ok(!declared(sourceOf('api/src/contracts/tasks-board.ts')).includes('CreateTaskBodySchema'))
  assert.match(readFileSync(resolve(repoRoot, 'api/src/routes/tasks.ts'), 'utf8'),
    /parseInput\(CreateTicketInputSchema, request\.body, reply\)/)
})

test('TK-V5: a program whose holder is not admitted is refused before the tool runs, whatever it names', async (t) => {
  const refusals: string[] = []
  const unknownTarget = () => ({ projectId: randomUUID(), boardId: randomUUID() })
  for (const target of [unknownTarget(), unknownTarget()]) {
    // The credential and team are admitted per call before any tool runs; here admission itself fails.
    const server = buildNessieMcpServer({
      teams: [], scopes: ['boards_read', 'boards_write'],
      contextIn: async () => ({ code: 'TEAM_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.' }),
    })
    const client = new Client({ name: 'no-admitted-holder', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    await server.connect(service)
    await client.connect(caller)
    t.after(async () => {
      await client.close()
      await server.close()
    })
    const result = await client.callTool({ name: 'nessie_tool_run_write',
      arguments: { name: 'nessie_task_create', arguments: { ...target, title: 'x' } } })
    assert.equal(result.isError, true)
    refusals.push(JSON.stringify(result.content))
  }
  assert.match(refusals[0]!, /TEAM_UNAVAILABLE/)
  assert.equal(refusals[0], refusals[1])
})

/** The real client, recording every model method a call reaches. */
const recording = (prisma: PrismaClient): { prisma: PrismaClient; touched: string[] } => {
  const touched: string[] = []
  const recorded = new Proxy(prisma, {
    get: (target, model) => {
      if (typeof model !== 'string' || model.startsWith('$') || model.startsWith('_')) return Reflect.get(target, model)
      return new Proxy(Reflect.get(target, model) as object, {
        get: (delegate, method) => {
          const value = Reflect.get(delegate, method)
          if (typeof method !== 'string' || typeof value !== 'function') return value
          return (...args: unknown[]) => {
            touched.push(`${model}.${method}`)
            return (value as (...inner: unknown[]) => unknown).apply(delegate, args)
          }
        },
      })
    },
  }) as PrismaClient
  return { prisma: recorded, touched }
}
/** Reads of the ticket's board, labels, type, epic, sprint or row: the target a refused call must never reach. */
const TARGET_READS = /^(board|boardColumn|taskLabel|taskLabelLink|taskType|iteration|task)\./

/** A board in another organisation: it exists, and nobody in the harness's organisation may see it. */
const hiddenBoard = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({ data: { name: `hidden-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { name: 'hidden', organizationId: organization.id } })
  const board = await prisma.board.create({
    data: { projectId: project.id, organizationId: organization.id, name: 'Hidden', isDefault: true, position: 0 } })
  return { organizationId: organization.id, projectId: project.id, boardId: board.id }
}

/** A target that exists and may be read, one that exists and is hidden, and one that is missing. */
const targetsFor = (h: RouteHarness, hidden: { projectId: string; boardId: string }) => [
  { projectId: h.ids.projectId, boardId: h.ids.defaultBoardId },
  { projectId: hidden.projectId, boardId: hidden.boardId },
  { projectId: randomUUID(), boardId: randomUUID() },
]

const mcpContext = (prisma: PrismaClient, h: RouteHarness, userId: string, scopes: McpToolContext['scopes'],
  asked: string[] = [], teamId?: string): McpToolContext => ({
  actorContext: {
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: h.ids.organizationId, projectId: h.ids.projectId, ...(teamId ? { teamId } : {}) },
  },
  encryptionKeyRing: { activeVersion: 'test', keys: { test: 'ticket-create-verb' } },
  checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
  getTask: async () => null,
  isProjectAccessibleToActor: async (_actor: unknown, projectId: string) => {
    asked.push(projectId)
    return projectId === h.ids.projectId && userId !== h.ids.outsiderId
  },
  knowledge: null, prisma, scopes,
}) as unknown as McpToolContext

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('TK-V5: MCP settles the caller before it reads the target, and answers the same whatever the target is', async (t) => {
  const prisma = new PrismaClient()
  const record = recording(prisma)
  const h = await createRouteHarness(record.prisma, [registerTaskRoutes])
  const hidden = await hiddenBoard(prisma)
  t.after(async () => {
    await h.close()
    await prisma.organization.delete({ where: { id: hidden.organizationId } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const targets = targetsFor(h, hidden)

  // Without the section's scope: refused by name, and nothing and nobody is read.
  for (const target of targets) {
    record.touched.length = 0
    const asked: string[] = []
    await assert.rejects(() => mcp.run(mcpContext(record.prisma, h, h.ids.memberId, ['boards_read'], asked), { ...target, title: 'x' }),
      (error: unknown) => error instanceof McpScopeError && error.required === 'boards_write')
    assert.deepEqual(record.touched, [])
    assert.deepEqual(asked, [])
  }

  // With the scope and without the project: one answer for a board that exists,
  // one that is hidden and one that is missing. The caller's own entitlement is
  // asked; the board is never read.
  const answers = []
  for (const target of targets) {
    record.touched.length = 0
    const asked: string[] = []
    answers.push(await mcp.run(mcpContext(record.prisma, h, h.ids.outsiderId, ['boards_read', 'boards_write'], asked),
      { ...target, title: 'x' }))
    assert.deepEqual(asked, [target.projectId])
    assert.deepEqual(record.touched, [])
  }
  assert.deepEqual(answers, Array(3).fill({ error: 'Project not found, or not one this account can reach.' }))

  // The one requirement MCP's schema adds is the handler's own too: a call that
  // reaches the handler with no project is refused there, before anything is read.
  record.touched.length = 0
  await assert.rejects(() => mcp.run(mcpContext(record.prisma, h, h.ids.memberId, ['boards_read', 'boards_write']),
    { boardId: h.ids.defaultBoardId, title: 'No project' }), { name: 'ZodError' })
  assert.deepEqual(record.touched, [])

  // A refusal is evidence only beside an allow: a member's same call makes the ticket.
  const created = await mcp.run(mcpContext(record.prisma, h, h.ids.memberId, ['boards_read', 'boards_write']),
    { projectId: h.ids.projectId, boardId: h.ids.defaultBoardId, title: 'Allowed' }) as { task: { id: string } }
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: created.task.id } })).boardId, h.ids.defaultBoardId)
})

runDatabaseTest('TK-V5: the route settles the caller before it reads the target, and answers the same whatever the target is', async (t) => {
  const prisma = new PrismaClient()
  const record = recording(prisma)
  const h = await createRouteHarness(record.prisma, [registerTaskRoutes])
  const hidden = await hiddenBoard(prisma)
  t.after(async () => {
    await h.close()
    await prisma.organization.delete({ where: { id: hidden.organizationId } }).catch(() => undefined)
    await prisma.$disconnect()
  })
  const targets = targetsFor(h, hidden)
  const create = (payload: object) => h.app.inject({ method: 'POST', url: '/api/v1/tasks', payload })

  // Someone who may not open the project gets one answer, whatever board is
  // named, and no board, label, type or ticket is read.
  h.as(h.ids.outsiderId)
  const answers = []
  for (const target of targets) {
    record.touched.length = 0
    const response = await create({ ...target, title: 'x' })
    assert.equal(response.statusCode, 404, response.body)
    answers.push(response.body)
    assert.deepEqual(record.touched.filter((call) => TARGET_READS.test(call)), [])
  }
  assert.equal(new Set(answers).size, 1)

  // The allow beside it: a member's identical call makes the ticket.
  h.as(h.ids.memberId)
  record.touched.length = 0
  const allowed = await create({ projectId: h.ids.projectId, boardId: h.ids.defaultBoardId, title: 'Allowed' })
  assert.equal(allowed.statusCode, 201, allowed.body)
  assert.ok(await prisma.task.findUnique({ where: { id: allowed.json().data.id as string } }), 'the member\'s call made the ticket')
})

runDatabaseTest('TK-V4: one argument through the route and through MCP makes the same ticket, event and announcement', async (t) => {
  const prisma = new PrismaClient()
  const h = await createRouteHarness(prisma, [registerTaskRoutes])
  t.after(async () => {
    await h.close()
    await prisma.$disconnect()
  })
  const { organizationId, projectId } = h.ids
  await prisma.$transaction(async (tx) => {
    await seedBoardTaskTypes(tx, { id: h.ids.defaultBoardId, projectId, organizationId })
  })
  const types = await prisma.taskType.findMany({ where: { boardId: h.ids.defaultBoardId } })
  const typeId = types.find((type) => type.systemNameKey === 'feature')!.id
  const epic = (await h.app.inject({ method: 'POST', url: '/api/v1/tasks',
    payload: { title: 'Epic', projectId, typeId: types.find((type) => type.systemNameKey === 'epic')!.id } })).json().data.id as string
  const iteration = await prisma.iteration.create({ data: { projectId, organizationId, name: 'Sprint 1', position: 0 } })
  const label = await prisma.taskLabel.create({ data: {
    boardId: h.ids.defaultBoardId, projectId, organizationId, name: 'bug', normalizedName: 'bug', color: '#112233' } })
  const team = await prisma.team.findFirstOrThrow({ where: { projectId } })
  const agent = await prisma.agent.create({
    data: { name: 'Builder', organizationId, teamId: team.id, ownerUserId: h.ids.memberId } })
  const uploads = [await h.upload(h.ids.memberId), await h.upload(h.ids.memberId)]
  t.after(() => prisma.agent.deleteMany({ where: { id: agent.id } }))

  // Every argument the verb has, apart from attachmentIds, which MCP does not offer.
  const input = {
    title: '  Payments revamp  ', purpose: 'Why', detail: 'How', projectId, boardId: h.ids.defaultBoardId, parentTaskId: epic,
    typeId, labelIds: [label.id], priority: 'high' as const, dueDate: '2026-12-24T10:00:00Z', assigneeUserId: h.ids.secondMemberId,
    assigneeAgentId: agent.id, ownerUserId: h.ids.secondMemberId, iterationId: iteration.id, storyPoints: 3,
  }
  const viaRoute = await h.app.inject({ method: 'POST', url: '/api/v1/tasks', payload: { ...input, attachmentIds: uploads } })
  assert.equal(viaRoute.statusCode, 201, viaRoute.body)
  const routeTaskId = viaRoute.json().data.id as string
  assert.equal(viaRoute.json().data.title, 'Payments revamp')

  const published: { event: string; data: unknown }[] = []
  const context = {
    ...mcpContext(prisma, h, h.ids.memberId, ['boards_read', 'boards_write'], [], team.id),
    getTask: async () => true as never,
    isProjectAccessibleToActor: async () => true,
    realtime: { publishWs: async (_scopes: unknown, event: { event: string; data: unknown }) => {
      published.push(event)
      return {} as never
    } },
  } as unknown as McpToolContext
  const viaMcp = await mcp.run(context, input) as { task: { id: string }; error?: string }
  assert.ok(viaMcp.task, JSON.stringify(viaMcp))
  const mcpTaskId = viaMcp.task.id

  // Each ticket has its own creation event. Verify both admission pointers
  // before comparing the fields the two entry points should store identically.
  const numbers: (number | null)[] = []
  const row = async (taskId: string) => {
    const { id, number, createdAt, updatedAt, assignmentEventId, columnEventId, ...rest } =
      await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    const created = await prisma.taskEvent.findFirstOrThrow({
      where: { taskId, eventType: 'created' }, select: { id: true },
    })
    assert.equal(assignmentEventId, created.id, 'assignment points to this ticket’s creation event')
    assert.equal(columnEventId, created.id, 'column points to this ticket’s creation event')
    numbers.push(number)
    return JSON.parse(JSON.stringify(rest))
  }
  const stored = await row(mcpTaskId)
  assert.deepEqual(stored, await row(routeTaskId))
  assert.equal(numbers[0], numbers[1]! + 1, 'each ticket takes the project’s next number')
  for (const [field, expected] of Object.entries({
    title: 'Payments revamp', purpose: 'Why', detail: 'How', projectId, boardId: h.ids.defaultBoardId, parentTaskId: epic, typeId,
    priority: 'high', dueDate: '2026-12-24T10:00:00.000Z', assigneeUserId: h.ids.secondMemberId, assigneeAgentId: agent.id,
    ownerUserId: h.ids.secondMemberId, iterationId: iteration.id, storyPoints: 3, status: 'assigned',
  })) assert.deepEqual(stored[field], expected, field)

  const labels = (taskId: string) => prisma.taskLabelLink.findMany({ where: { taskId } })
    .then((links) => links.map(({ labelId }) => labelId))
  assert.deepEqual(await labels(routeTaskId), [label.id])
  assert.deepEqual(await labels(mcpTaskId), [label.id])
  const files = (taskId: string) => prisma.attachment.findMany({ where: { taskId } })
    .then((rows) => rows.map(({ id }) => id).sort())
  assert.deepEqual(await files(routeTaskId), [...uploads].sort())
  assert.deepEqual(await files(mcpTaskId), [])

  // The same events, carrying the same facts apart from the door's own authorship.
  const events = async (taskId: string) => (await prisma.taskEvent.findMany({ where: { taskId } }))
    .map(({ eventType, payload }) => ({
    eventType,
    ...Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'by' && key !== 'origin')),
  }))
  // The route also links the uploads it was given; MCP offers none, so only the route has that event.
  const withoutFiles = async (taskId: string) => (await events(taskId)).filter(({ eventType }) => eventType !== 'attachment_added')
  assert.deepEqual(await events(mcpTaskId), await withoutFiles(routeTaskId))
  assert.deepEqual((await events(routeTaskId)).map(({ eventType }) => eventType).sort(), ['attachment_added', 'created', 'labels_changed'])
  assert.deepEqual(((await events(routeTaskId)).find(({ eventType }) => eventType === 'attachment_added')?.attachmentIds as string[] | undefined)?.slice().sort(), [...uploads].sort())
  assert.deepEqual(Object.fromEntries(Object.entries((await events(routeTaskId)).find(({ eventType }) => eventType === 'created')!)
    .filter(([key]) => ['eventType', 'assigneeUserId', 'boardId', 'columnId', 'typeId', 'parentTaskId'].includes(key))), {
    eventType: 'created', assigneeUserId: h.ids.secondMemberId, boardId: h.ids.defaultBoardId, columnId: null, typeId, parentTaskId: epic,
  })
  assert.deepEqual((await events(routeTaskId)).find(({ eventType }) => eventType === 'labels_changed'),
    { eventType: 'labels_changed', added: [label.id], removed: [] })

  // A new ticket reaches every open board of its team from either door.
  assert.deepEqual(h.published.filter(({ event }) => event === 'task.updated').map(({ data }) => data)
      .filter((data) => (data as { taskId: string }).taskId === routeTaskId),
    [{ taskId: routeTaskId, status: 'assigned' }])
  assert.deepEqual(published, [{ event: 'task.updated', data: { taskId: mcpTaskId, status: 'assigned' } }])
})

test('P8c: nessie_task_create declares boards_write and the MCP runner refuses before tool.run', async (t) => {
  assert.equal(mcp.requiredScope, 'boards_write')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  let lookedUp = false
  const server = buildNessieMcpServer({
    scopes: ['boards_read'],
    teams: [{ teamId: randomUUID(), publicId: 'team-1', name: 'Team' }],
    contextIn: async () => ({
      context: {
        scopes: ['boards_read'],
        prisma: new Proxy({}, { get: () => { lookedUp = true; throw new Error('DB touched before scope gate') } }),
        getTask: async () => { lookedUp = true; return null },
      } as unknown as McpToolContext,
    }),
  })
  const client = new Client({ name: 'p8c-scope-test', version: '1.0.0' })
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  t.after(async () => { await client.close(); await server.close() })

  const res = await client.callTool({
    name: 'nessie_tool_run_write',
    arguments: {
      name: 'nessie_task_create',
      arguments: { projectId: randomUUID(), title: 'Should refuse before run' },
    },
  })
  assert.equal(res.isError, true)
  const content = (res.content as { type: string; text: string }[])[0]?.text ?? ''
  const payload = JSON.parse(content) as { scope?: string; error?: string }
  assert.equal(payload.scope, 'boards_write')
  assert.equal(lookedUp, false, 'declared scope must refuse before any lookup inside tool.run')
})
