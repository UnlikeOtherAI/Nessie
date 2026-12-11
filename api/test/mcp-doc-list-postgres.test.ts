import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { z } from 'zod'

import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { openDocListCursor } from '../src/mcp/tools/document-cursor.js'
import { DOC_LIST_DEFAULT_LIMIT } from '../src/mcp/tools/documents.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../src/routes/knowledge-page-reads.js'
import { LEDGER_PAGES, LOCKERS_PAGES, seedDocumentListWorld, SISTER_PAGES, type Seat } from './mcp-doc-list-fixture.js'

/**
 * `nessie_doc_list` against a real database, the real provider, the page
 * summaries route it stands beside and, through the real MCP server, as a
 * connected program calls it. The cast and the spaces are the fixture's.
 *
 * - MC-J2, MC-S3: a 1,000-page space pages to the end with every page once.
 * - Size: the 80-page space stays under 20,000 characters in one answer.
 * - MC-H1: pages the person cannot read change no page, order or cursor, with
 *   team A and with team B selected. Nothing in an answer counts them.
 * - MC-H2, MC-H3: a missing, private or other team's space answers as one.
 * - MC-U3: a partial list says so; a cursor that is not one this list returned
 *   is refused, with its matched allow.
 *
 * Each call costs a live authority proof, and a page of the big space a read
 * of all its rows, so no test here makes more than about ten calls.
 */

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

test('nessie_doc_list is a Documents read that says what it returns and that it is paged', () => {
  const definition = tool('nessie_doc_list')
  assert.equal(definition.effect, 'read')
  assert.ok(nessieMcpToolSections().find((section) => section.id === 'documents')!.tools
    .some((entry) => entry.name === 'nessie_doc_list'))
  assert.match(definition.description, /nessie_doc_get/u)
  assert.match(definition.description, /nessie_doc_search/u)
  assert.match(definition.description, /nextCursor/u)
  const schema = z.object(definition.inputSchema)
  assert.deepEqual(Object.keys(schema.shape).sort(), ['cursor', 'limit', 'spaceId'])
  assert.equal(schema.shape.cursor.unwrap().safeParse('').success, false)
  assert.equal(schema.shape.cursor.unwrap().safeParse('x'.repeat(4001)).success, false)
})

type Summary = {
  id: string
  title: string
  kind: string
  updatedAt: string
  parentPageId?: string
  childPageIds?: string[]
}
type ListPage = { pages: Summary[]; nextCursor: string | null }
type Answer = { isError: boolean; text: string; payload: Record<string, unknown> }

const SUMMARY_KEYS = ['childPageIds', 'id', 'kind', 'parentPageId', 'title', 'updatedAt']
/** What the list used to carry for every page. None of it belongs in a listing. */
const PAGE_OBJECT_KEYS = ['body', 'createdBy', 'indexing', 'labels', 'latestVersion', 'metadata', 'mime',
  'organizationId', 'projectId', 'publishedReadOnly', 'publishedVersion', 'publishedVersionId', 'revision',
  'shareCount', 'sizeBytes', 'status', 'summary', 'visibility']
const SPACE_UNREACHABLE = { error: 'Space not found, or not one this account can use.' }
const PAGE_UNREACHABLE = { error: 'Document not found, or not one this account can use.' }
const CURSOR_INVALID = { code: 'CURSOR_INVALID', error: 'That cursor is not one this list returned.', retryable: false }

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('nessie_doc_list answers as the person and the selected team allow', async t => {
  const world = await seedDocumentListWorld()
  const { ledger, lockers, sister } = world
  let current: McpToolContext | null = null
  const server = buildNessieMcpServer({ contextIn: async () => ({ context: current! }), teams: [] })
  const client = new Client({ name: 'doc-list-client', version: '1' })
  const [caller, service] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(service), client.connect(caller)])
  const app = Fastify({ logger: false })
  registerKnowledgePageReadRoutes(app, {
    prisma: world.prisma, knowledgeProvider: world.provider,
    requireActorContext: (request: { headers: Record<string, unknown> }) =>
      world.contextFor(request.headers['x-doc-list-seat'] as Seat).actorContext,
  } as unknown as KnowledgeRouteDeps, createKnowledgeAccess({ prisma: world.prisma,
    knowledgeProvider: world.provider } as unknown as KnowledgeRouteDeps))
  t.after(async () => {
    await Promise.allSettled([client.close(), server.close(), app.close()])
    await world.cleanup()
  })

  /** As a connected program calls it: the real server, runner and JSON. */
  const call = async (
    seat: Seat, name: string, args: Record<string, unknown>, overrides: Partial<McpToolContext> = {},
  ): Promise<Answer> => {
    current = world.contextFor(seat, overrides)
    const result = await client.callTool({ name: 'nessie_tool_run_read', arguments: { name, arguments: args } })
    const text = (result.content as { text: string }[])[0]!.text
    // A refused input is the protocol's own error text, not a tool's JSON.
    const payload = text.startsWith('{') ? JSON.parse(text) as Record<string, unknown> : {}
    return { isError: result.isError === true || text.startsWith('MCP error'), text, payload }
  }
  const list = async (seat: Seat, args: Record<string, unknown>) => {
    const answer = await call(seat, 'nessie_doc_list', args)
    assert.equal(answer.isError, false, answer.text)
    return { ...answer, page: answer.payload as unknown as ListPage }
  }
  /** Up to `count` pages from the first, each with the text its answer carried. */
  const pagesFrom = async (seat: Seat, spaceId: string, count: number, args: Record<string, unknown> = {}) => {
    const pages: { page: ListPage; text: string }[] = []
    let cursor: string | undefined
    while (pages.length < count) {
      const { page, text } = await list(seat, { spaceId, ...args, ...(cursor ? { cursor } : {}) })
      pages.push({ page, text })
      cursor = page.nextCursor ?? undefined
      if (!cursor) break
    }
    return pages
  }
  /** Every page to the end. No space here needs more than ten. */
  const pageAll = (seat: Seat, spaceId: string, args: Record<string, unknown> = {}) =>
    pagesFrom(seat, spaceId, 11, args)
  // A sealed cursor carries a fresh IV on every call, so stability is checked on the
  // rows and the page the cursor opens at, not on the ciphertext bytes.
  const targetOf = (seat: Seat, spaceId: string, limit: number, cursor: string | null) =>
    cursor === null ? null : openDocListCursor(world.contextFor(seat), spaceId, limit, cursor)?.lastPageId
  const stable = (seat: Seat, spaceId: string, limit: number | undefined, { page }: { page: ListPage }) => ({
    pages: page.pages, next: targetOf(seat, spaceId, limit ?? DOC_LIST_DEFAULT_LIMIT, page.nextCursor),
  })
  const stablePages = async (seat: Seat, spaceId: string, count: number, args: { limit?: number } = {}) =>
    (await pagesFrom(seat, spaceId, count, args)).map((entry) => stable(seat, spaceId, args.limit, entry))
  const idsOf = (pages: { page: ListPage }[]) => pages.flatMap(({ page }) => page.pages.map(row => row.id))

  /** The route's rows, in the tool's summary shape. */
  const routeSummaries = async (seat: Seat, spaceId: string): Promise<Summary[]> => {
    const response = await app.inject({ method: 'GET', url: `/api/knowledge-base/spaces/${spaceId}/page-summaries`,
      headers: { 'x-doc-list-seat': seat } })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json().data as Record<string, unknown>[]).map((page) => ({
      id: page.id as string, title: page.title as string, kind: page.kind as string,
      updatedAt: page.updatedAt as string,
      ...(page.parentPageId ? { parentPageId: page.parentPageId as string } : {}),
      ...((page.childPageIds as string[]).length ? { childPageIds: page.childPageIds as string[] } : {}),
    }))
  }

  // Before the hidden pages exist: the whole of the big space, and each
  // answer that will be compared with the same one after they exist.
  const benLedger = await pageAll('ben:a', ledger.spaceId)
  const teamAAnswers = async (seat: Seat) => [stable(seat, ledger.spaceId, 200,
    await list(seat, { spaceId: ledger.spaceId, limit: 200 })),
  stable(seat, lockers.spaceId, undefined, await list(seat, { spaceId: lockers.spaceId }))]
  const before = {
    'ben:a': await teamAAnswers('ben:a'), 'owen:a': await teamAAnswers('owen:a'),
    'dev:b': await stablePages('dev:b', sister.spaceId, 1, { limit: 200 }),
    'owen:b': await stablePages('owen:b', sister.spaceId, 1, { limit: 200 }),
  }
  let hidden: Awaited<ReturnType<typeof world.addHiddenPages>> | null = null

  await t.test('the list is summaries: id, title, kind and updatedAt, with the folder tree and no page object', async () => {
    const { page } = await list('ben:a', { spaceId: lockers.spaceId })
    assert.equal(page.pages.length, LOCKERS_PAGES)
    assert.equal(page.nextCursor, null, 'a whole space of 80 pages is one answer')
    const kinds = new Set(page.pages.map(row => row.kind))
    for (const kind of ['document', 'folder', 'file', 'spreadsheet', 'package']) assert.ok(kinds.has(kind), kind)
    const ids = new Set(page.pages.map(row => row.id))
    const folders = new Set(page.pages.filter(row => row.kind === 'folder').map(row => row.id))
    for (const row of page.pages) {
      for (const key of Object.keys(row)) assert.ok(SUMMARY_KEYS.includes(key), `${key} in ${JSON.stringify(row)}`)
      for (const key of PAGE_OBJECT_KEYS) assert.equal(key in row, false, `${key} is the page object, not a summary`)
      for (const child of row.childPageIds ?? []) assert.ok(ids.has(child), 'a listed child is a listed page')
      if (row.parentPageId) assert.ok(folders.has(row.parentPageId), 'a parent is a listed folder')
    }
    const root = page.pages.find(row => row.kind === 'document' && !row.parentPageId)!
    assert.deepEqual(Object.keys(root).sort(), ['id', 'kind', 'title', 'updatedAt'])
    assert.match(root.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/u)
    assert.ok(page.pages.some(row => row.childPageIds?.length), 'folders list their children')
    assert.ok(page.pages.some(row => row.parentPageId), 'children name their folder')
  })

  await t.test('MC-J2, MC-S3: the 1,000-page space pages to the end with every page once, 100 at a time by default', async () => {
    assert.deepEqual(benLedger.map(({ page }) => page.pages.length), Array(10).fill(100))
    assert.deepEqual(benLedger.map(({ page }) => targetOf('ben:a', ledger.spaceId, DOC_LIST_DEFAULT_LIMIT, page.nextCursor)),
      [...benLedger.slice(0, -1).map(({ page }) => page.pages.at(-1)!.id), null])
    const ids = idsOf(benLedger)
    assert.equal(new Set(ids).size, LEDGER_PAGES, 'no page twice')
    assert.deepEqual(new Set(ids), new Set(ledger.pages.map(page => page.id)), 'every page, and only these')
    // The same pages asked for again carry the same rows and the same cursor target.
    assert.deepEqual(await stablePages('ben:a', ledger.spaceId, 2), benLedger.slice(0, 2)
      .map((entry) => stable('ben:a', ledger.spaceId, undefined, entry)))
    const wide = await pagesFrom('ben:a', ledger.spaceId, 2, { limit: 200 })
    assert.deepEqual(wide.map(({ page }) => page.pages.length), [200, 200])
    assert.deepEqual(idsOf(wide), idsOf(benLedger.slice(0, 4)), 'a wider page carries the same rows in the same order')
    assert.equal(targetOf('ben:a', ledger.spaceId, 200, wide[1]!.page.nextCursor),
      targetOf('ben:a', ledger.spaceId, DOC_LIST_DEFAULT_LIMIT, benLedger[3]!.page.nextCursor),
      'and continues where the narrow ones do')
    const narrow = await pagesFrom('ben:a', lockers.spaceId, 4, { limit: 30 })
    assert.deepEqual(narrow.map(({ page }) => page.pages.length), [30, 30, 20])
    assert.deepEqual(narrow.map(({ page }) => targetOf('ben:a', lockers.spaceId, 30, page.nextCursor)),
      [narrow[0]!.page.pages.at(-1)!.id, narrow[1]!.page.pages.at(-1)!.id, null])
    // Above the ceiling, or not a whole number, is an input error refused before any read.
    for (const limit of [201, 0, 1.5]) {
      const refused = await call('ben:a', 'nessie_doc_list', { spaceId: lockers.spaceId, limit })
      assert.equal(refused.isError, true, String(limit))
      assert.match(refused.text, /"code":"MCP_TOOL_INPUT_INVALID".*"path":"limit"/u)
    }
  })

  await t.test('a list cursor is sealed to the credential, the space and the limit that issued it', async () => {
    const first = await list('dev:b', { spaceId: sister.spaceId, limit: 200 })
    assert.match(first.page.nextCursor!, /^dlc1\./u)
    const asOtherCredential = (credentialId: string) => ({
      actorContext: { ...world.contextFor('dev:b').actorContext,
        actionContext: { ...world.contextFor('dev:b').actorContext.actionContext, agentCredentialId: credentialId } },
    })
    const [, secondPage] = await pageAll('dev:b', sister.spaceId, { limit: 200 })
    for (const overrides of [asOtherCredential(randomUUID()), { cursorSecret: 'another-deployment-secret' }]) {
      const refused = await call('dev:b', 'nessie_doc_list',
        { spaceId: sister.spaceId, limit: 200, cursor: first.page.nextCursor }, overrides)
      assert.deepEqual(refused.payload, CURSOR_INVALID)
    }
    // Without a cursor secret or an agent credential, the tool refuses before reading.
    for (const overrides of [{ cursorSecret: undefined }, { actorContext: { ...world.contextFor('dev:b').actorContext,
      actionContext: { ...world.contextFor('dev:b').actorContext.actionContext, agentCredentialId: undefined } } }]) {
      assert.deepEqual((await call('dev:b', 'nessie_doc_list',
        { spaceId: sister.spaceId, limit: 200, cursor: first.page.nextCursor }, overrides)).payload,
      { error: 'Document listing is unavailable on this connection.' })
    }
    // Another space of the same team, and another limit on the same space, are refused.
    assert.deepEqual((await call('dev:b', 'nessie_doc_list',
      { spaceId: sister.spaceId, limit: 50, cursor: first.page.nextCursor })).payload, CURSOR_INVALID)
    // Matched allow: the same credential, space and limit continues the list.
    const next = await list('dev:b', { spaceId: sister.spaceId, limit: 200, cursor: first.page.nextCursor })
    assert.deepEqual(next.page, secondPage!.page)
  })

  await t.test('size: one answer for the 80-page space stays under 20,000 characters', async () => {
    const { page, text } = await list('ben:a', { spaceId: lockers.spaceId })
    assert.equal(page.pages.length, LOCKERS_PAGES)
    t.diagnostic(`nessie_doc_list on the 80-page space: ${text.length} characters`)
    assert.ok(text.length < 20_000, `${text.length} characters`)
  })

  await t.test('team A’s readers get the page-summaries route’s own rows, in its order', async () => {
    for (const seat of ['ben:a', 'pam:a', 'owen:a'] as const) {
      assert.deepEqual((await list(seat, { spaceId: lockers.spaceId })).page.pages,
        await routeSummaries(seat, lockers.spaceId), seat)
    }
    assert.deepEqual(benLedger.flatMap(({ page }) => page.pages), await routeSummaries('ben:a', ledger.spaceId))
    // Pam reads the rota in its published form: by its published caption, at the root.
    const pam = (await list('pam:a', { spaceId: lockers.spaceId })).page.pages
      .find(row => row.id === lockers.rotaId)!
    assert.equal(pam.title, 'Lighthouse keeper rota for the winter.')
    assert.equal(pam.parentPageId, undefined)
  })

  await t.test('MC-H3: team B’s readers get the route’s rows for their space, and none of team A’s', async () => {
    for (const seat of ['dev:b', 'owen:b'] as const) {
      assert.deepEqual(idsOf(await pageAll(seat, sister.spaceId)), (await routeSummaries(seat, sister.spaceId))
        .map(row => row.id), seat)
    }
  })

  await t.test('MC-H1: with team A selected, hidden pages beside every page change no answer', async () => {
    hidden = await world.addHiddenPages()
    assert.equal(hidden.inLedger.length, LEDGER_PAGES, 'as many hidden pages as visible ones')
    for (const seat of ['ben:a', 'owen:a'] as const) assert.deepEqual(await teamAAnswers(seat), before[seat], seat)
  })

  await t.test('MC-H1: the first half of the big space matches what it was without the hidden pages', async () => {
    assert.ok(hidden)
    const pages = await pagesFrom('ben:a', ledger.spaceId, 5)
    assert.deepEqual(pages.map((entry) => stable('ben:a', ledger.spaceId, undefined, entry)),
      benLedger.slice(0, 5).map((entry) => stable('ben:a', ledger.spaceId, undefined, entry)))
  })

  await t.test('MC-H1: the second half too, to the end, with every visible page once and no hidden one', async () => {
    assert.ok(hidden)
    const cursor = benLedger[4]!.page.nextCursor
    const rest: { page: ListPage; text: string }[] = []
    let next: string | null | undefined = cursor
    while (next) {
      const { page, text } = await list('ben:a', { spaceId: ledger.spaceId, cursor: next })
      rest.push({ page, text })
      next = page.nextCursor
    }
    assert.deepEqual(rest.map((entry) => stable('ben:a', ledger.spaceId, undefined, entry)),
      benLedger.slice(5).map((entry) => stable('ben:a', ledger.spaceId, undefined, entry)))
    const ids = [...idsOf(benLedger.slice(0, 5)), ...idsOf(rest)]
    assert.equal(new Set(ids).size, LEDGER_PAGES, 'no page twice')
    assert.deepEqual(new Set(ids), new Set(ledger.pages.map(page => page.id)), 'every visible page, and no hidden one')
    assert.equal(rest.at(-1)!.page.nextCursor, null)
  })

  await t.test('MC-H1: the hidden pages exist for their own reader, and for her the list is the route’s too', async () => {
    assert.ok(hidden)
    const pam = (await list('pam:a', { spaceId: ledger.spaceId, limit: 200 })).page.pages
    assert.ok(pam.some(row => hidden!.inLedger.includes(row.id)), 'Pam reads the pages hidden from the others')
    assert.equal(pam.length, 200, 'a full page for her too')
    assert.deepEqual(pam, (await routeSummaries('pam:a', ledger.spaceId)).slice(0, 200))
  })

  await t.test('MC-H1, MC-H3: with team B selected, team A’s pages are not listed and its hidden ones change nothing', async () => {
    assert.ok(hidden)
    for (const seat of ['dev:b', 'owen:b'] as const) {
      assert.deepEqual(await stablePages(seat, sister.spaceId, 1, { limit: 200 }), before[seat], seat)
    }
    const ids = idsOf(await pageAll('dev:b', sister.spaceId))
    assert.deepEqual(new Set(ids), new Set(sister.pages.map(page => page.id)))
    assert.equal(new Set(ids).size, SISTER_PAGES)
  })

  await t.test('MC-H2: a missing space, a private one and another team’s answer the same', async () => {
    for (const spaceId of [randomUUID(), world.pamPrivateId, sister.spaceId, hidden!.inLedger[0]]) {
      const answer = await call('ben:a', 'nessie_doc_list', { spaceId })
      assert.deepEqual(answer.payload, SPACE_UNREACHABLE)
      assert.equal(answer.isError, true)
    }
    // The organisation owner, seated in either team, reaches none of the other.
    assert.deepEqual((await call('owen:a', 'nessie_doc_list', { spaceId: sister.spaceId })).payload, SPACE_UNREACHABLE)
    assert.deepEqual((await call('owen:b', 'nessie_doc_list', { spaceId: ledger.spaceId })).payload, SPACE_UNREACHABLE)
    // Matched allow: the caller’s own space.
    assert.equal((await list('ben:a', { spaceId: lockers.spaceId })).page.pages.length, LOCKERS_PAGES)
  })

  await t.test('MC-H2: on the other document reads, a hidden page answers as a missing one', async () => {
    assert.ok(hidden)
    const missing = await call('ben:a', 'nessie_doc_get', { pageId: randomUUID() })
    assert.deepEqual(missing.payload, PAGE_UNREACHABLE)
    for (const pageId of [hidden.inLedger[0], hidden.pamPrivate[0], sister.pages[0]!.id]) {
      assert.equal((await call('ben:a', 'nessie_doc_get', { pageId })).text, missing.text)
      assert.equal((await call('ben:a', 'nessie_doc_versions', { pageId })).text, missing.text)
    }
  })

  await t.test('MC-U3: a partial list says so, and a cursor that is not one this list returned is refused', async () => {
    const [first, second] = await pageAll('dev:b', sister.spaceId, { limit: 200 })
    assert.equal(first!.page.pages.length, 200)
    assert.equal(targetOf('dev:b', sister.spaceId, 200, first!.page.nextCursor), first!.page.pages.at(-1)!.id,
      'a next cursor says the list is partial')
    assert.equal(second!.page.pages.length, SISTER_PAGES - 200)
    assert.equal(second!.page.nextCursor, null, 'the end says so')
    assert.equal('total' in first!.page, false, 'nothing in an answer counts pages this reader cannot see')
    for (const cursor of ['not-an-id', randomUUID(), hidden!.inSister[0], ledger.pages[0]!.id]) {
      assert.deepEqual((await call('dev:b', 'nessie_doc_list', { spaceId: sister.spaceId, cursor })).payload, CURSOR_INVALID)
    }
    // Matched allow: the cursor continues the list with the same space and limit.
    const next = await list('dev:b', { spaceId: sister.spaceId, cursor: first!.page.nextCursor, limit: 200 })
    assert.deepEqual(next.page, second!.page)
    // Without a sealed cursor, an arbitrary page id is refused rather than naming an offset.
    assert.deepEqual((await call('dev:b', 'nessie_doc_list',
      { spaceId: sister.spaceId, cursor: second!.page.pages.at(-1)!.id })).payload, CURSOR_INVALID)
    const exact = await pagesFrom('dev:b', sister.spaceId, 3, { limit: 130 })
    assert.equal(targetOf('dev:b', sister.spaceId, 130, exact[1]!.page.nextCursor), exact[1]!.page.pages.at(-1)!.id)
    const end = await list('dev:b', { spaceId: sister.spaceId, cursor: exact[1]!.page.nextCursor, limit: 130 })
    assert.deepEqual(end.page, { pages: exact[2]!.page.pages, nextCursor: null }, 'the last short page ends the list')
    assert.equal(end.page.pages.length, SISTER_PAGES - 260)
  })

  await t.test('each refusal has a matched allow, and the list reads nothing it should not', async () => {
    const fingerprint = async () => JSON.stringify(await Promise.all([
      world.prisma.auditLog.count({ where: { organizationId: world.org.id } }),
      world.prisma.knowledgePage.count({ where: { organizationId: world.org.id } }),
      world.prisma.knowledgePage.aggregate({ where: { organizationId: world.org.id }, _sum: { revision: true } }),
      world.prisma.knowledgePageVersion.count({ where: { page: { organizationId: world.org.id } } }),
    ]))
    const unchanged = await fingerprint()
    const definition = tool('nessie_doc_list')
    const run = async (seat: Seat, input: Record<string, unknown>, overrides: Partial<McpToolContext> = {}) =>
      definition.run(world.contextFor(seat, overrides), z.object(definition.inputSchema).parse(input)) as Promise<
        Record<string, unknown>>
    // Scope: none, and the write scope alone.
    for (const scopes of [[], ['documents_write']] as McpToolContext['scopes'][]) {
      await assert.rejects(run('ben:a', { spaceId: ledger.spaceId }, { scopes }), McpScopeError)
    }
    // Policy: the route's knowledge_page view decision, refused for this call only.
    assert.deepEqual(await run('ben:a', { spaceId: ledger.spaceId },
      { checkPolicy: async () => ({ allowed: false, reasonCode: 'TEST_DENIED' }) }),
    { error: 'Knowledge base access denied: TEST_DENIED' })
    assert.equal(await fingerprint(), unchanged)
    // Matched allows: the same call with the scope and the policy restored.
    assert.equal(((await run('ben:a', { spaceId: lockers.spaceId })).pages as unknown[]).length, LOCKERS_PAGES)
    assert.equal(await fingerprint(), unchanged, 'reads write nothing')
  })

  await t.test('MC-J2: a connected program finds a page, pages its space to the end, lists its versions and reads an older one', async () => {
    const described = await client.callTool({ name: 'nessie_tool_section_get',
      arguments: { tools: ['nessie_doc_list'] } })
    const schema = (JSON.parse((described.content as { text: string }[])[0]!.text) as {
      tools: { inputSchema: { properties: Record<string, { maximum?: number }> } }[]
    }).tools[0]!.inputSchema.properties
    assert.equal(schema.limit!.maximum, 200)
    const found = await call('ben:a', 'nessie_doc_search', { query: 'fog signal was tested every week' })
    assert.ok((found.payload.hits as { id: string }[]).some(hit => hit.id === ledger.beaconId), found.text)
    assert.ok(idsOf(await pageAll('ben:a', ledger.spaceId, { limit: 200 })).includes(ledger.beaconId))
    const history = await call('ben:a', 'nessie_doc_versions', { pageId: ledger.beaconId })
    const versions = history.payload.versions as { id: string; versionNumber: number }[]
    assert.deepEqual(versions.map(version => version.versionNumber), [2, 1])
    const older = await call('ben:a', 'nessie_doc_get', { pageId: ledger.beaconId, versionId: versions[1]!.id })
    assert.equal((older.payload.version as { body: string }).body, '<p>The fog signal was tested every week.</p>')
  })
})
