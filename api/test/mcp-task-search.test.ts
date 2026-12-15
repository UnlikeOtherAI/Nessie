import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { z } from 'zod'
import { TICKET_SEARCH_FILTER_KEYS, type TicketSearchFilters } from '@nessie/team-admin'

import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import {
  TASK_SEARCH_EXCLUDED_FILTERS,
  taskSearchFiltersOf,
  taskSearchInputSchema,
  taskSearchTools,
} from '../src/mcp/tools/task-search.js'
import { readTaskDocuments } from '../src/mcp/tools/task-documents.js'

const Input = z.object(taskSearchInputSchema)

/** One value for every input, and both assignee kinds, so every filter an input can set is set. */
const everyInput = (assignee: 'user' | 'agent') => Input.parse({
  text: 'login', projectId: randomUUID(), boardId: randomUUID(), status: 'review', priority: 'high',
  assignee: { kind: assignee, id: randomUUID() }, unassigned: true, typeId: randomUUID(), isEpic: false,
  parentTaskId: 'none', cursor: 'tsc1.cursor', limit: 10,
})

test('every TicketSearchFilters key is an input of nessie_task_search or a written exclusion', () => {
  const set = new Set<keyof TicketSearchFilters>([
    ...Object.keys(taskSearchFiltersOf(everyInput('user'))),
    ...Object.keys(taskSearchFiltersOf(everyInput('agent'))),
  ] as (keyof TicketSearchFilters)[])
  const excluded = new Set(Object.keys(TASK_SEARCH_EXCLUDED_FILTERS))
  for (const key of TICKET_SEARCH_FILTER_KEYS) {
    assert.ok(set.has(key) !== excluded.has(key),
      `${key} must be set by exactly one of an input or the exclusion list`)
  }
  for (const key of set) assert.ok(TICKET_SEARCH_FILTER_KEYS.includes(key), `${key} is not a search filter`)
  for (const key of excluded) {
    assert.ok(TICKET_SEARCH_FILTER_KEYS.includes(key as keyof TicketSearchFilters), `${key} is not a search filter`)
  }
  assert.deepEqual([...excluded].sort(), ['direction', 'includeArchived', 'unmappedAssignee'])
})

test('each input maps to its own filter, and a person or agent assignee to its own key', () => {
  const person = taskSearchFiltersOf(everyInput('user'))
  assert.equal(person.assigneeAgentId, undefined)
  assert.equal(typeof person.assigneeUserId, 'string')
  const agent = taskSearchFiltersOf(everyInput('agent'))
  assert.equal(agent.assigneeUserId, undefined)
  assert.equal(typeof agent.assigneeAgentId, 'string')
  assert.equal(taskSearchFiltersOf(Input.parse({})).limit, 25, 'a page defaults to 25 tickets')
  // Every declared input reaches the filters: an input that changes nothing would be a silent no-op.
  for (const name of Object.keys(taskSearchInputSchema)) {
    const base = taskSearchFiltersOf(Input.parse({}))
    const one = taskSearchFiltersOf(Input.parse({ [name]: (everyInput('user') as Record<string, unknown>)[name] }))
    assert.notDeepEqual(one, base, `${name} sets no filter`)
  }
})

test('the limit is at most 50 and the assignee names a person or an agent', () => {
  assert.equal(Input.safeParse({ limit: 50 }).success, true)
  assert.equal(Input.safeParse({ limit: 51 }).success, false)
  assert.equal(Input.safeParse({ limit: 0 }).success, false)
  assert.equal(Input.safeParse({ assignee: { kind: 'team', id: randomUUID() } }).success, false)
  assert.equal(Input.safeParse({ assignee: { kind: 'user', id: 'Ben' } }).success, false)
  assert.equal('includeArchived' in (Input.parse({ includeArchived: true }) as object), false,
    'an excluded filter is dropped, never passed through')
})

test('nessie_task_search is a Projects read that points to nessie_task_get for the full ticket', async () => {
  const projects = nessieMcpToolSections().find(section => section.id === 'projects')!
  const tool = projects.tools.find(candidate => candidate.name === 'nessie_task_search')
  assert.ok(tool, 'registered in Projects and tickets')
  assert.equal(tool.effect, 'read')
  assert.match(tool.description, /nessie_task_get/)
  assert.match(tool.description, /nextCursor/)
  await assert.rejects(() => tool.run({ scopes: [] } as never, {}), McpScopeError)
  await assert.rejects(() => tool.run({ scopes: ['documents_read'] } as never, {}),
    (error: unknown) => error instanceof McpScopeError && error.required === 'boards_read')
})

test('without a cursor secret or an agent credential the search refuses before reading', async () => {
  const [tool] = taskSearchTools()
  const prisma = new Proxy({}, { get: () => { throw new Error('No read may happen') } })
  const actorContext = { actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: 'r' } }
  for (const context of [
    { scopes: ['boards_read'], prisma, actorContext: { ...actorContext,
      actionContext: { ...actorContext.actionContext, agentCredentialId: randomUUID() } } },
    { scopes: ['boards_read'], prisma, actorContext, cursorSecret: 'secret' },
  ]) {
    assert.deepEqual(await tool!.run(context as never, {}),
      { error: 'Ticket search is unavailable on this connection.' })
  }
})

test('a credential without documents_read is told why no linked documents were read', async () => {
  const prisma = new Proxy({}, { get: () => { throw new Error('No read may happen') } })
  const result = await readTaskDocuments({ scopes: ['boards_read'], prisma } as never, randomUUID())
  assert.deepEqual(result, { documentsNotRead: 'Linked documents need the documents_read scope.' })
  assert.equal('documents' in result, false, 'no count or empty list stands in for an unread one')
})
