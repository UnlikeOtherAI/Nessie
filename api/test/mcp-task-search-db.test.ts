import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { canUserReadRunDerivedRecord, runIsSearchSafe } from '@nessie/runtime'
import { listAccessibleProjectIds, searchProjectTasks, type TicketSearchFilters } from '@nessie/team-admin'

import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { seedTaskSearchWorld } from './mcp-task-search-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

type Card = { id: string; parent?: { id: string }; [key: string]: unknown }
type SearchPage = { tasks: Card[]; hasMore: boolean; nextCursor?: string }

dbTest('nessie_task_search and a ticket’s documents answer as the person, the team and the credential allow', async t => {
  const w = await seedTaskSearchWorld()
  let current: McpToolContext | null = null
  const server = buildNessieMcpServer({ contextIn: async () => ({ context: current! }), teams: [] })
  const client = new Client({ name: 'task-search-client', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await server.connect(service)
  await client.connect(caller)
  t.after(async () => { await client.close(); await server.close(); await w.cleanup() })

  const call = async (context: McpToolContext, name: string, args: Record<string, unknown>) => {
    current = context
    const result = await client.callTool({ name: 'nessie_tool_run_read', arguments: { name, arguments: args } })
    const text = (result.content as { text: string }[])[0]!.text
    return { isError: result.isError === true, text, payload: JSON.parse(text) as Record<string, unknown> }
  }
  const search = async (context: McpToolContext, args: Record<string, unknown>) => {
    const result = await call(context, 'nessie_task_search', args)
    assert.equal(result.isError, false, result.text)
    return { ...result, page: result.payload as unknown as SearchPage }
  }
  /** Every page to the end, with the text each answer carried. */
  const pageAll = async (context: McpToolContext, args: Record<string, unknown>) => {
    const pages: { ids: string[]; hasMore: boolean; cursor?: string; size: number }[] = []
    let cursor: string | undefined
    do {
      const { page, text } = await search(context, { ...args, ...(cursor ? { cursor } : {}) })
      pages.push({ ids: page.tasks.map(card => card.id), hasMore: page.hasMore, cursor: page.nextCursor,
        size: text.length })
      cursor = page.nextCursor
      assert.ok(pages.length < 40, 'paging ends')
    } while (cursor)
    return pages
  }

  const ben = w.contextFor(w.ben.id, w.teamA.id, 'credential-ben-a')
  const english = w.visible.filter((_, i) => !w.czech(i))

  await t.test('MC-F3: every filter equals the search ticket_search runs for the same viewer', async () => {
    const viewer = { isOrganizationAdmin: false, organizationId: w.org.id, teamId: w.teamA.id, userId: w.ben.id }
    const projectIds = await listAccessibleProjectIds(w.prisma, viewer)
    const builtin = async (filters: TicketSearchFilters) => (await searchProjectTasks(w.prisma, w.org.id,
      { ...filters, limit: 50 }, { projectIds, teamId: w.teamA.id, viewer: w.ben.id, isReadable: async task =>
        await runIsSearchSafe(w.prisma, {
          runId: task.runId, organizationId: w.org.id, teamId: w.teamA.id, viewer: w.ben.id,
        }) && canUserReadRunDerivedRecord(w.prisma, { organizationId: w.org.id, runId: task.runId,
          uoaIdentity: undefined, userId: w.ben.id }) })).data.map(task => task.id)
    const cases: [Record<string, unknown>, TicketSearchFilters][] = [
      [{ status: 'review' }, { status: 'review' }],
      [{ priority: 'urgent' }, { priority: 'urgent' }],
      [{ assignee: { kind: 'user', id: w.ben.id } }, { assigneeUserId: w.ben.id }],
      [{ assignee: { kind: 'agent', id: w.agent.id } }, { assigneeAgentId: w.agent.id }],
      [{ unassigned: true }, { unassigned: true }],
      [{ typeId: w.types.bug }, { typeId: w.types.bug }],
      [{ typeId: 'none' }, { typeId: 'none' }],
      [{ isEpic: true }, { isEpic: true }],
      [{ isEpic: false, status: 'done' }, { isEpic: false, status: 'done' }],
      [{ parentTaskId: w.epics[2] }, { parentTaskId: w.epics[2] }],
      [{ parentTaskId: 'none', priority: 'medium' }, { parentTaskId: 'none', priority: 'medium' }],
      // MC-F1: words in a Czech title, matched as the reader matches today.
      [{ text: 'přihlášení' }, { text: 'přihlášení' }],
      [{ text: 'ENG-2001' }, { text: 'ENG-2001' }],
      [{ text: 'checkout total', boardId: w.work.board.id, assignee: { kind: 'user', id: w.ben.id } },
        { text: 'checkout total', boardId: w.work.board.id, assigneeUserId: w.ben.id }],
    ]
    for (const [input, filters] of cases) {
      const expected = await builtin(filters)
      assert.ok(expected.length > 0, `${JSON.stringify(input)} finds something`)
      const { page } = await search(ben, { ...input, limit: 50 })
      assert.deepEqual(page.tasks.map(card => card.id), expected, JSON.stringify(input))
    }
    const czech = (await search(ben, { text: 'přihlášení' })).page.tasks
    assert.equal(czech.length, w.visible.filter((_, i) => w.czech(i)).length)
  })

  await t.test('cards carry the compact fields and leave out the description and every null', async () => {
    const { page } = await search(ben, { text: 'ENG-2001' })
    const card = page.tasks[0]!
    assert.equal(card.id, w.visible[1])
    assert.deepEqual(Object.keys(card).sort(), ['assignee', 'column', 'commentCount', 'id', 'key', 'labels', 'number', 'origin',
      'priority', 'status', 'title', 'type', 'updatedAt'])
    assert.deepEqual(card.assignee, { kind: 'agent', id: w.agent.id, name: 'Release helper' })
    assert.deepEqual(card.labels, ['frontend', 'payments'])
    assert.deepEqual(card.origin, { kind: 'mirrored', provider: 'linear',
      url: 'https://linear.app/acme/issue/ENG-2001', writable: true })
    assert.equal(card.type, 'Bug')
    assert.equal(typeof card.column, 'string')
    const child = (await search(ben, { parentTaskId: w.epics[0], limit: 1 })).page.tasks[0]!
    assert.deepEqual(child.parent, { id: w.epics[0], title: 'Checkout reliability epic 0' })
    assert.ok(typeof child.dueDate === 'string')
    for (const card of page.tasks) {
      for (const field of ['detail', 'purpose', 'fieldValues', 'runId']) assert.equal(field in card, false, field)
      assert.equal(Object.values(card).includes(null), false)
    }
  })

  await t.test('MC-F2, MC-H2: hidden, missing and sibling-team ids give the same empty answer', async () => {
    const empty = (await search(ben, { parentTaskId: randomUUID() })).text
    assert.deepEqual(JSON.parse(empty), { tasks: [], hasMore: false })
    for (const args of [{ parentTaskId: w.secretEpic }, { projectId: w.secret.id }, { projectId: randomUUID() },
      { projectId: w.sibling.id }, { boardId: w.secret.board.id }, { boardId: w.sibling.board.id },
      { boardId: randomUUID() }, { parentTaskId: w.hiddenRun[0]!.id }]) {
      assert.equal((await search(ben, args)).text, empty, JSON.stringify(args))
    }
    const epic = (await pageAll(ben, { parentTaskId: w.epics[0], limit: 50 })).flatMap(page => page.ids)
    assert.deepEqual(new Set(epic), new Set(w.visible.filter((_, i) => i % 4 === 0)))
    assert.equal(epic.length, 100)
  })

  await t.test('MC-H3: the selected team is the boundary, in both directions', async () => {
    const owenA = w.contextFor(w.owen.id, w.teamA.id, 'credential-owen')
    const owenB = w.contextFor(w.owen.id, w.teamB.id, 'credential-owen')
    const siblingIds = new Set(w.siblingTickets.map(ticket => ticket.id))
    const inA = (await pageAll(owenA, { text: 'checkout total', limit: 50 })).flatMap(page => page.ids)
    assert.ok(inA.length > english.length, 'an organisation admin reaches Secret in team A')
    assert.equal(inA.some(id => siblingIds.has(id)), false, 'nothing of team B with team A selected')
    const inB = (await pageAll(owenB, { text: 'checkout total', limit: 50 })).flatMap(page => page.ids)
    assert.deepEqual(new Set(inB), siblingIds, 'only team B with team B selected')
    assert.deepEqual((await search(owenB, { text: 'přihlášení' })).page.tasks, [])
    assert.ok((await search(owenA, { text: 'přihlášení' })).page.tasks.length > 0)
    assert.deepEqual((await search(ben, { text: 'sibling' })).page.tasks, [])
    const ticket = await call(owenB, 'nessie_task_get', { taskId: w.linkedTicket })
    assert.match(ticket.text, /not one this account can reach/)
  })

  await t.test('MC-F4: a cursor continues only for the credential that issued it', async () => {
    const first = (await search(ben, { text: 'checkout total', limit: 10 })).page
    assert.ok(first.nextCursor)
    const replay = async (context: McpToolContext, args: Record<string, unknown> = {}) =>
      call(context, 'nessie_task_search', { text: 'checkout total', limit: 10, cursor: first.nextCursor, ...args })
    for (const [who, context] of [
      ['another credential of Ben', w.contextFor(w.ben.id, w.teamA.id, 'credential-ben-b')],
      ['Carol, with the same projects', w.contextFor(w.carol.id, w.teamA.id, 'credential-carol')],
    ] as const) {
      const refused = await replay(context)
      assert.equal(refused.isError, true, who)
      assert.equal(refused.payload.code, 'CURSOR_INVALID', who)
    }
    assert.equal((await replay(ben, { status: 'done' })).payload.code, 'CURSOR_INVALID', 'other filters')
    const next = await replay(ben)
    assert.equal(next.isError, false, next.text)
    const ids = (next.payload as unknown as SearchPage).tasks.map(card => card.id)
    assert.equal(ids.length, 10)
    assert.equal(ids.some(id => first.tasks.some(card => card.id === id)), false)
  })

  await t.test('MC-F4, MC-H1: paging ends with every admitted ticket once, the same with or without hidden rows', async () => {
    const withHidden = await pageAll(ben, { text: 'checkout total', limit: 50 })
    const all = withHidden.flatMap(page => page.ids)
    assert.equal(new Set(all).size, all.length, 'no ticket twice')
    assert.deepEqual(new Set(all), new Set([...english, ...w.epics]), 'every admitted ticket (full words then epics), and no hidden one')
    assert.deepEqual(all.slice(english.length), w.epics)
    await w.prisma.task.deleteMany({ where: { id: { in: w.hiddenRun.map(ticket => ticket.id) } } })
    const without = await pageAll(ben, { text: 'checkout total', limit: 50 })
    assert.deepEqual(without.map(({ ids, hasMore }) => ({ ids, hasMore })),
      withHidden.map(({ ids, hasMore }) => ({ ids, hasMore })), 'the same pages and order')
    // Each cursor issued beside hidden rows continues exactly as the one issued without them.
    for (const [index, page] of withHidden.entries()) {
      if (!page.cursor) continue
      const { page: continued } = await search(ben, { text: 'checkout total', limit: 50, cursor: page.cursor })
      assert.deepEqual(continued.tasks.map(card => card.id), without[index + 1]!.ids)
    }
  })

  await t.test('size: a 50-ticket page of the 400-ticket board stays under 40,000 characters', async () => {
    const pages = await pageAll(ben, { boardId: w.work.board.id, limit: 50 })
    assert.equal(pages.flatMap(page => page.ids).length, w.visible.length + w.epics.length)
    const largest = Math.max(...pages.map(page => page.size))
    t.diagnostic(`largest nessie_task_search page: ${largest} characters`)
    assert.ok(largest < 40_000, `${largest} characters`)
  })

  await t.test('the board answer lists no tickets and stays under 20,000 characters on the 400-ticket board', async () => {
    const board = await call(ben, 'nessie_board_get', { projectId: w.work.id, boardId: w.work.board.id })
    assert.equal(board.isError, false, board.text)
    t.diagnostic(`nessie_board_get on the 400-ticket board: ${board.text.length} characters`)
    // The search is the one way to enumerate tickets: the board answer has no list, and says where it went.
    assert.equal('tasks' in board.payload, false, 'the board answer has no tasks key')
    assert.equal('truncated' in board.payload, false, 'nothing is listed, so nothing is truncated')
    assert.match(String(board.payload.tickets), /nessie_task_search/, 'an old client is told where the tickets went')
    assert.deepEqual((board.payload.epics as { id: string }[]).map((epic) => epic.id).sort(), [...w.epics].sort(),
      'the board still lists its epics')
    assert.ok(board.text.length < 20_000, `the board answer is ${board.text.length} characters`)
  })

  await t.test('MC-F7: documents lists the readable links only, with no count of the rest', async () => {
    const read = async (context: McpToolContext) => {
      const result = await call(context, 'nessie_task_get', { taskId: w.linkedTicket })
      assert.equal(result.isError, false, result.text)
      return result.payload
    }
    const before = await read(ben)
    assert.deepEqual(before.documents, [
      { id: w.documents.plan.id, title: 'Checkout plan', kind: 'document' },
      { id: w.documents.handbook.id, title: 'Release handbook', kind: 'document' },
    ])
    assert.equal(JSON.stringify(before).includes(w.documents.carolNotes.id), false, 'Carol’s page is absent')
    assert.equal('documentsNotRead' in before, false)
    await w.prisma.knowledgeSpace.update({ where: { id: w.documents.handbook.spaceId },
      data: { visibility: 'private', userId: w.carol.id } })
    const after = await read(ben)
    assert.deepEqual(after.documents, [{ id: w.documents.plan.id, title: 'Checkout plan', kind: 'document' }],
      'a link withheld after its space changed is absent; the readable link stays')
    assert.equal(JSON.stringify(after).includes(w.documents.handbook.id), false)
    const boardsOnly = await read(w.contextFor(w.ben.id, w.teamA.id, 'credential-ben-a', ['boards_read']))
    assert.equal('documents' in boardsOnly, false)
    assert.match(String(boardsOnly.documentsNotRead), /documents_read/)
  })
})
