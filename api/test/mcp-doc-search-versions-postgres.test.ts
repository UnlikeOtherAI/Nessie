import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createNativeKnowledgeProvider, ensureMyDocsSpace, type KnowledgePageRecord } from '@nessie/knowledge'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'

import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import type { KnowledgeAccess } from '../src/services/knowledge-reader.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { openDocVersionsCursor } from '../src/mcp/tools/document-cursor.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { registerKnowledgePageReadRoutes } from '../src/routes/knowledge-page-reads.js'
import { checkPolicy } from '../src/services/policy.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'

/**
 * `nessie_doc_search`, `nessie_doc_versions`, `nessie_doc_get` and its
 * `versionId` read, against a real database, the real provider and the routes
 * they stand beside.
 *
 * Every read is asked of the route and of the tool for the same person and the
 * same selected team, and the answers must agree: a member (Ben), a reader of
 * one document's published version only (Pam), a reader of one document only
 * through a person-to-person share (Sam), the organisation owner seated in
 * team A and again in team B (Owen), and a team B member (Dev).
 */

const dbSuite = process.env.DATABASE_URL ? describe : describe.skip

const tool = (name: string) => {
  const found = nessieMcpTools().find((candidate) => candidate.name === name)
  assert.ok(found, `${name} is not registered`)
  return found
}

test('the find and history tools are Documents reads that say when to use them', () => {
  const documents = nessieMcpToolSections().find((section) => section.id === 'documents')
  assert.ok(documents)
  const names = documents.tools.map((entry) => entry.name)
  for (const name of ['nessie_doc_search', 'nessie_doc_versions']) {
    assert.ok(names.includes(name), `${name} is not in Documents`)
    const definition = tool(name)
    assert.equal(definition.effect, 'read')
    assert.match(definition.description, /Use it (when|to) /u)
    assert.match(definition.description, /nessie_doc_get/u)
  }
  assert.match(tool('nessie_doc_get').description, /versionId from nessie_doc_versions/u)
  assert.match(tool('nessie_doc_list').description, /nessie_doc_search/u)
})

type Person = 'ben' | 'pam' | 'sam' | 'owen' | 'dev'
type Seat = `${Person}:${'a' | 'b'}`
type Hit = { id: string; title: string; kind: string; spaceId: string; snippet: string; updatedAt: string }
type VersionsAnswer = { error: string } | { ids: string[]; calls: number }

const PEOPLE: readonly Person[] = ['ben', 'pam', 'sam', 'owen', 'dev']
const SEATS: readonly Seat[] = ['ben:a', 'pam:a', 'sam:a', 'owen:a', 'owen:b', 'dev:b']
const UNREACHABLE = { error: 'Document not found, or not one this account can use.' }
const VERSION_UNREACHABLE = { error: 'Version not found, or not one this account can use.' }

dbSuite('paired-agent document search and history', () => {
  const prisma = new PrismaClient()
  const provider = createNativeKnowledgeProvider(prisma)
  const app = Fastify({ logger: false })
  let embedCalls = 0
  // A model client that can only be counted: a query embedding is a billed
  // call, so it is the effect a refused search must never have.
  const modelClient = {
    embeddingModel: 'doc-search-test-embedding',
    embed: async () => {
      embedCalls += 1
      return new Array<number>(EMBEDDING_DIMENSIONS).fill(0.01)
    },
  }
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider } as unknown as KnowledgeRouteDeps)
  // The same five members the MCP endpoint takes from the route's access.
  const knowledge: KnowledgeAccess = {
    buildDisclosureViewer: access.buildDisclosureViewer,
    buildViewer: access.buildViewer,
    canReadVersion: access.canReadVersion,
    filterReadablePages: access.filterReadablePages,
    provider: access.provider,
  }
  const actors = new Map<Seat, AuthorizedActionContext>()
  const ids = {} as Record<Person, string> & {
    organization: string; teamA: string; teamB: string; projectA: string; projectB: string; protectedProject: string
    spaceA: string; spaceB: string; myDocs: string
  }
  const pages = {} as Record<'lamp' | 'budget' | 'rota' | 'notes' | 'history' | 'twinB', KnowledgePageRecord>
  const rotaVersions = {} as { published: string; draft: string }

  const createDocument = async (spaceId: string, projectId: string, title: string, body: string, author: string) =>
    provider.createPage({ organizationId: ids.organization, projectId, spaceId, title, kind: 'document', body,
      createdBy: author, authorId: author, authorType: 'user' })

  const contextFor = (seat: Seat, overrides: Partial<McpToolContext> = {}): McpToolContext => ({
    actorContext: actors.get(seat)!,
    checkPolicy: (client, actor, resourceType, action) => checkPolicy(client, actor, resourceType, action),
    cursorSecret: 'mcp-doc-search-cursor-secret',
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-doc-search-encryption-root' } },
    getTask: async () => null,
    isProjectAccessibleToActor: async () => true,
    knowledge,
    prisma,
    scopes: ['documents_read'],
    sharedModelClient: modelClient as never,
    spreadsheet: null,
    ...overrides,
  })

  /** As a runner call: the SDK parses the arguments against the schema first. */
  const run = async (name: string, seat: Seat, input: Record<string, unknown>, overrides?: Partial<McpToolContext>) => {
    const definition = tool(name)
    return definition.run(contextFor(seat, overrides), z.object(definition.inputSchema).parse(input)) as Promise<
      Record<string, unknown>>
  }

  const headers = (seat: Seat) => ({ 'x-doc-search-seat': seat })

  const routeSearch = async (seat: Seat, body: Record<string, unknown>) => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/knowledge/search', headers: headers(seat),
      payload: body })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().data as Array<{ page: Omit<Hit, 'snippet'>; snippet: string }>
  }

  const mcpSearch = async (seat: Seat, input: Record<string, unknown>) => {
    const result = await run('nessie_doc_search', seat, input)
    assert.ok(Array.isArray(result.hits), JSON.stringify(result))
    return result.hits as Hit[]
  }

  /** The route's hits, projected to the tool's compact shape. */
  const searchParity = async (seat: Seat, input: Record<string, unknown>) => {
    const route = (await routeSearch(seat, input)).map(({ page, snippet }) => ({
      id: page.id, title: page.title, kind: page.kind, spaceId: page.spaceId, snippet, updatedAt: page.updatedAt,
    }))
    const mcp = await mcpSearch(seat, input)
    assert.deepEqual(mcp, route, `${seat} searched ${JSON.stringify(input)}`)
    return mcp
  }

  const routeVersions = async (seat: Seat, pageId: string) => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/knowledge/pages/${pageId}/versions`,
      headers: headers(seat) })
    return response.statusCode === 200
      ? (response.json().data as Array<{ id: string }>).map((version) => version.id)
      : { status: response.statusCode }
  }

  /** The page route's answer for this reader, without the envelope the tool does not carry. */
  const PAGE_ENVELOPE = ['policyChainTrace', 'researchReader', 'sourceRef', 'visibilityReason']
  const routePage = async (seat: Seat, pageId: string) => {
    const response = await app.inject({ method: 'GET', url: `/api/v1/knowledge/pages/${pageId}`,
      headers: headers(seat) })
    if (response.statusCode !== 200) return { httpStatus: response.statusCode }
    return Object.fromEntries(Object.entries(response.json().data as Record<string, unknown>)
      .filter(([key]) => !PAGE_ENVELOPE.includes(key)))
  }

  /**
   * `nessie_doc_get` serves this reader the page `GET /api/v1/knowledge/pages/:pageId`
   * serves, or refuses it as the route does.
   */
  const pageParity = async (seat: Seat, pageId: string): Promise<Record<string, unknown> | null> => {
    const route = await routePage(seat, pageId)
    const mcp = await run('nessie_doc_get', seat, { pageId })
    if ('httpStatus' in route) {
      assert.deepEqual(mcp, UNREACHABLE, `${seat} is refused the page by the route (${route.httpStatus})`)
      return null
    }
    assert.ok('page' in mcp, `${seat} reads the page through the route: ${JSON.stringify(mcp)}`)
    // Over the wire the server's JSON drops the optional row-fact keys left undefined.
    assert.deepEqual(JSON.parse(JSON.stringify(mcp.page)), route, `${seat} reads ${pageId}`)
    return mcp
  }

  /** Every page of the tool's answer, followed by its cursor to the end. */
  const mcpVersions = async (seat: Seat, pageId: string): Promise<VersionsAnswer> => {
    const collected: string[] = []
    let cursor: string | null = null
    let calls = 0
    do {
      const result = await run('nessie_doc_versions', seat, { pageId, ...(cursor ? { cursor } : {}) })
      calls += 1
      if ('error' in result) return { error: result.error as string }
      const versions = result.versions as Array<{ id: string }>
      assert.ok(versions.length <= 50)
      collected.push(...versions.map((version) => version.id))
      cursor = result.nextCursor as string | null
    } while (cursor)
    return { ids: collected, calls }
  }

  /** The versions the route gives this reader are exactly the versions the tool gives them. */
  const versionsParity = async (seat: Seat, pageId: string): Promise<string[] | null> => {
    const route = await routeVersions(seat, pageId)
    const mcp = await mcpVersions(seat, pageId)
    if (!Array.isArray(route)) {
      assert.deepEqual(mcp, UNREACHABLE, `${seat} is refused versions by the route (${route.status})`)
      return null
    }
    assert.ok('ids' in mcp, `${seat} reads versions through the route: ${JSON.stringify(mcp)}`)
    assert.deepEqual(mcp.ids, route, `${seat} versions of ${pageId}`)
    return mcp.ids
  }

  const effectFingerprint = async () => JSON.stringify(await Promise.all([
    prisma.auditLog.count({ where: { organizationId: ids.organization } }),
    prisma.knowledgePageVersion.count({ where: { page: { organizationId: ids.organization } } }),
    prisma.knowledgePage.aggregate({ where: { organizationId: ids.organization }, _sum: { revision: true } }),
    prisma.knowledgePageShare.count({ where: { organizationId: ids.organization } }),
  ]))

  before(async () => {
    const organization = await prisma.organization.create({ data: { name: `doc-search-${randomUUID()}` } })
    ids.organization = organization.id
    for (const person of PEOPLE) {
      ids[person] = (await prisma.user.create({ data: {
        email: `doc-search-${person}-${randomUUID()}@test.local`, displayName: person,
      } })).id
    }
    await prisma.organizationMember.createMany({ data: PEOPLE.map((person) => ({
      organizationId: organization.id, userId: ids[person], role: person === 'owen' ? 'owner' : 'member',
    })) })
    const team = async (name: string) => {
      const project = await prisma.project.create({ data: { name, organizationId: organization.id } })
      const created = await prisma.team.create({ data: { name, projectId: project.id } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: created.id } })
      return { projectId: project.id, teamId: created.id }
    }
    const a = await team('Harbour')
    const b = await team('Sister harbour')
    Object.assign(ids, { teamA: a.teamId, teamB: b.teamId, projectA: a.projectId, projectB: b.projectId })
    ids.protectedProject = (await prisma.project.create({ data: {
      name: 'Protected roster', organizationId: organization.id, teamId: a.teamId, visibility: 'protected',
    } })).id
    await prisma.teamMember.createMany({ data: [
      ...(['ben', 'pam', 'sam', 'owen'] as const).map((person) => ({ teamId: a.teamId, userId: ids[person] })),
      ...(['dev', 'owen'] as const).map((person) => ({ teamId: b.teamId, userId: ids[person] })),
    ] })
    await prisma.projectMember.createMany({ data: [
      ...(['ben', 'pam', 'sam'] as const).map((person) => ({ projectId: a.projectId, userId: ids[person],
        role: 'member' as const })),
      { projectId: b.projectId, userId: ids.dev, role: 'member' as const },
      { projectId: ids.protectedProject, userId: ids.ben, role: 'member' as const },
    ] })
    await seedDefaultPolicies(prisma, organization.id, ids.owen)

    const admission = createUoaHumanAdmission(prisma, { uoaConfigured: false } as never)
    for (const seat of SEATS) {
      const [person, side] = seat.split(':') as [Person, 'a' | 'b']
      const selected = side === 'a' ? a : b
      const prepared = await prepareActorHumanAuthority(admission, {
        actionContext: { requestId: randomUUID(), teamId: selected.teamId, agentCredentialId: randomUUID() },
        actor: { actorId: ids[person], actorType: 'user', roles: [person === 'owen' ? 'owner' : 'member'] },
        tenant: { organizationId: organization.id, projectId: selected.projectId, teamId: selected.teamId },
      } as AuthorizedActionContext)
      assert.equal(prepared.decision.status, 'allowed', seat)
      actors.set(seat, prepared.actorContext!)
    }
    const deps = {
      prisma,
      knowledgeProvider: provider,
      sharedModelClient: modelClient,
      requireActorContext: (request: { headers: Record<string, unknown> }) =>
        actors.get(request.headers['x-doc-search-seat'] as Seat),
    } as unknown as KnowledgeRouteDeps
    registerKnowledgePageReadRoutes(app, deps, access)

    ids.spaceA = (await provider.createSpace({ organizationId: organization.id, projectId: a.projectId,
      teamId: a.teamId, name: 'Harbour documents', visibility: 'project', createdBy: ids.ben })).id
    ids.spaceB = (await provider.createSpace({ organizationId: organization.id, projectId: b.projectId,
      teamId: b.teamId, name: 'Sister harbour documents', visibility: 'project', createdBy: ids.dev })).id
    ids.myDocs = (await ensureMyDocsSpace(prisma, { organizationId: organization.id, projectId: a.projectId,
      teamId: a.teamId, userId: ids.ben })).spaceId

    pages.lamp = await createDocument(ids.spaceA, a.projectId, 'Lamp care',
      '<p>The lighthouse lamp is cleaned every week.</p>', ids.ben)
    pages.budget = await createDocument(ids.spaceA, a.projectId, 'Harbour budget',
      '<p>The lighthouse budget covers fuel and the keeper.</p>', ids.ben)
    // Published once, then redrafted from the protected roster: Pam and Sam
    // may read the published version only.
    pages.rota = await createDocument(ids.spaceA, a.projectId, 'Keeper rota',
      '<p>Lighthouse keeper rota for the winter.</p>', ids.ben)
    await provider.publishPage({ organizationId: organization.id, pageId: pages.rota.id, actorUserId: ids.ben })
    const redrafted = await provider.updatePage(pages.rota.id, { organizationId: organization.id,
      body: '<p>Lighthouse keeper rota drawn from the protected roster.</p>', versionIntent: 'version',
      authorId: ids.ben, authorType: 'user' })
    rotaVersions.published = pages.rota.latestVersion!.id
    rotaVersions.draft = redrafted!.latestVersion!.id
    assert.notEqual(rotaVersions.published, rotaVersions.draft)
    await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: organization.id,
      versionId: rotaVersions.draft, scopeType: 'project', scopeId: ids.protectedProject } })
    // Ben's own notes, which Sam reaches only through a share.
    pages.notes = await createDocument(ids.myDocs, a.projectId, 'Notes for Sam',
      '<p>Lighthouse notes, first draft.</p>', ids.ben)
    // Published once: a draft that never was is replaced by the next one and leaves the list.
    await provider.publishPage({ organizationId: ids.organization, pageId: pages.notes.id, actorUserId: ids.ben })
    await provider.updatePage(pages.notes.id, { organizationId: organization.id,
      body: '<p>Lighthouse notes, second draft.</p>', versionIntent: 'version', authorId: ids.ben, authorType: 'user' })
    await prisma.knowledgePageShare.create({ data: { organizationId: organization.id, pageId: pages.notes.id,
      spaceId: ids.myDocs, granteeUserId: ids.sam, grantedByUserId: ids.ben, access: 'view' } })
    // A long history, so the version list pages.
    pages.history = await createDocument(ids.spaceA, a.projectId, 'Long history', '<p>Revision 1</p>', ids.ben)
    await prisma.knowledgePageVersion.createMany({ data: Array.from({ length: 52 }, (_, index) => ({
      pageId: pages.history.id, versionNumber: index + 2, body: `<p>Revision ${index + 2}</p>`,
      authorType: 'user' as const, authorId: ids.ben,
    })) })
    pages.twinB = await createDocument(ids.spaceB, b.projectId, 'Sister lighthouse',
      '<p>The sister harbour lighthouse lamp.</p>', ids.dev)
  })

  after(async () => {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: ids.organization } })
    await prisma.user.deleteMany({ where: { id: { in: PEOPLE.map((person) => ids[person]) } } })
    await prisma.$disconnect()
  })

  test('search returns the route’s hits for the same person, team and query', async () => {
    for (const seat of SEATS) await searchParity(seat, { query: 'lighthouse' })
    for (const seat of ['ben:a', 'dev:b'] as const) {
      for (const input of [{ query: 'lighthouse', limit: 2 }, { query: 'lighthouse', spaceId: ids.spaceA },
        { query: 'lamp', spaceId: ids.spaceB }]) await searchParity(seat, input)
    }
    const ben = (await mcpSearch('ben:a', { query: 'lighthouse' })).map((hit) => hit.id)
    for (const page of [pages.lamp, pages.budget, pages.rota, pages.notes]) assert.ok(ben.includes(page.id))
    assert.ok(!ben.includes(pages.twinB.id), 'team B stays out of team A')

    // Pam finds the rota by its published words, captioned by them, and
    // never Ben's own notes.
    const pam = await mcpSearch('pam:a', { query: 'lighthouse' })
    const rota = pam.find((hit) => hit.id === pages.rota.id)
    assert.ok(rota)
    assert.equal(rota.title, 'Lighthouse keeper rota for the winter.')
    assert.doesNotMatch(rota.snippet, /protected roster/u)
    assert.ok(!pam.some((hit) => hit.id === pages.notes.id))

    assert.deepEqual((await mcpSearch('owen:b', { query: 'lighthouse' })).map((hit) => hit.id), [pages.twinB.id])
    assert.deepEqual((await mcpSearch('dev:b', { query: 'lighthouse' })).map((hit) => hit.id), [pages.twinB.id])
    // Another team's space answers as an unknown one does: nothing.
    assert.deepEqual(await mcpSearch('ben:a', { query: 'lamp', spaceId: ids.spaceB }), [])
    assert.deepEqual(await mcpSearch('ben:a', { query: 'lamp', spaceId: randomUUID() }), [])
  })

  test('versions match the route for a member, a published-only reader and a share-only reader', async () => {
    assert.deepEqual(await versionsParity('ben:a', pages.rota.id), [rotaVersions.draft, rotaVersions.published])
    assert.equal(await versionsParity('pam:a', pages.rota.id), null, 'Pam reads the published rota only')
    assert.equal(await versionsParity('sam:a', pages.rota.id), null, 'Sam is outside the protected roster too')
    assert.equal((await versionsParity('pam:a', pages.lamp.id))?.length, 1, 'matched allow for Pam')
    assert.equal((await versionsParity('sam:a', pages.notes.id))?.length, 2, 'Sam reads the shared notes')
    assert.equal(await versionsParity('pam:a', pages.notes.id), null, 'the share is Sam’s alone')
    assert.equal((await versionsParity('owen:a', pages.lamp.id))?.length, 1)
    assert.equal(await versionsParity('owen:b', pages.lamp.id), null, 'team B selected reads nothing of team A')

    // Fifty per call, newest first, to the end with every version once.
    const history = await mcpVersions('ben:a', pages.history.id)
    assert.ok('ids' in history)
    assert.equal(history.calls, 2)
    assert.equal(new Set(history.ids).size, 53)
    assert.deepEqual(history.ids, await routeVersions('ben:a', pages.history.id))
    const first = await run('nessie_doc_versions', 'ben:a', { pageId: pages.history.id })
    assert.equal((first.versions as unknown[]).length, 50)
    assert.match(first.nextCursor as string, /^dvc1\./u)

    // An older version, read under the same admission.
    const older = await run('nessie_doc_get', 'ben:a', { pageId: pages.rota.id, versionId: rotaVersions.published })
    const version = older.version as Record<string, unknown>
    assert.equal(version.id, rotaVersions.published)
    assert.equal(version.published, true)
    assert.equal(version.latest, false)
    assert.match(version.body as string, /for the winter/u)
    assert.deepEqual(await run('nessie_doc_get', 'pam:a', { pageId: pages.rota.id,
      versionId: rotaVersions.published }), UNREACHABLE, 'Pam may not open the history the route refuses her')
    assert.equal(((await run('nessie_doc_get', 'sam:a', { pageId: pages.notes.id,
      versionId: (await routeVersions('sam:a', pages.notes.id) as string[])[1] })).version as { versionNumber: number })
      .versionNumber, 1, 'Sam reads the first version through the share')
  })

  test('the page read is the page route’s for every reader, and serves a published-only reader as the route does', async () => {
    for (const seat of SEATS) {
      for (const page of Object.values(pages)) await pageParity(seat, page.id)
    }

    // Pam's rota is its published form: the published words, by their caption,
    // with nothing to edit and no history, as the route serves it.
    const rota = (await run('nessie_doc_get', 'pam:a', { pageId: pages.rota.id })).page as Record<string, unknown>
    assert.equal(rota.publishedReadOnly, true)
    assert.equal(rota.title, 'Lighthouse keeper rota for the winter.')
    assert.doesNotMatch(JSON.stringify(rota), /protected roster/u, 'no word of the draft')
    assert.deepEqual(await run('nessie_doc_get', 'pam:a', { pageId: pages.rota.id }), {
      page: rota,
      editingTools: [],
      ticketsNotRead: 'Linked tickets need the boards_read scope.',
    })
    // The published form opens the page and nothing else. The history, the
    // older version and the edit stay refused, as their routes refuse her.
    assert.deepEqual(await run('nessie_doc_versions', 'pam:a', { pageId: pages.rota.id }), UNREACHABLE)
    assert.deepEqual(await run('nessie_doc_get', 'pam:a', { pageId: pages.rota.id,
      versionId: rotaVersions.published }), UNREACHABLE)
    assert.deepEqual(await run('nessie_doc_update', 'pam:a', { pageId: pages.rota.id, body: '<p>Overwritten</p>' },
      { scopes: ['documents_read', 'documents_write'] }), UNREACHABLE)
    // Matched allow: Ben, who may read the whole history, reads the draft by its own title.
    assert.equal(((await run('nessie_doc_get', 'ben:a', { pageId: pages.rota.id })).page as { title: string }).title,
      'Keeper rota')
  })

  test('a connected program finds a page, lists its history and reads an older version', async () => {
    // The real MCP server and runners, as a client sees them.
    const server = buildNessieMcpServer({ teams: [], contextIn: async () => ({ context: contextFor('ben:a') }) })
    const client = new Client({ name: 'doc-search-journey', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const call = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args })
        return JSON.parse((result.content as Array<{ text: string }>)[0]!.text) as Record<string, unknown>
      }
      const described = await call('nessie_tool_section_get', { tools: ['nessie_doc_search', 'nessie_doc_versions'] })
      assert.deepEqual((described.tools as Array<{ effect: string }>).map((entry) => entry.effect), ['read', 'read'])
      assert.deepEqual(await call('nessie_tool_run_write', { name: 'nessie_doc_search', arguments: { query: 'rota' } }),
        { code: 'MCP_TOOL_EFFECT_MISMATCH', name: 'nessie_doc_search', effect: 'read',
          runner: 'nessie_tool_run_read', error: 'Use nessie_tool_run_read for nessie_doc_search.' })

      const found = await call('nessie_tool_run_read', { name: 'nessie_doc_search',
        arguments: { query: '  keeper rota  ', spaceId: ids.spaceA } })
      const hit = (found.hits as Hit[]).find((entry) => entry.title === 'Keeper rota')
      assert.ok(hit, JSON.stringify(found))
      const history = await call('nessie_tool_run_read', { name: 'nessie_doc_versions',
        arguments: { pageId: hit.id } })
      const versions = history.versions as Array<{ id: string; latest: boolean; published: boolean }>
      assert.deepEqual(versions.map(({ latest, published }) => ({ latest, published })),
        [{ latest: true, published: false }, { latest: false, published: true }])
      assert.equal(history.nextCursor, null)
      const older = await call('nessie_tool_run_read', { name: 'nessie_doc_get',
        arguments: { pageId: hit.id, versionId: versions[1]!.id } })
      assert.deepEqual(older.page, { id: pages.rota.id, spaceId: ids.spaceA, title: 'Keeper rota', kind: 'document',
        latestVersionId: rotaVersions.draft, publishedVersionId: rotaVersions.published })
      assert.equal((older.version as { body: string }).body, '<p>Lighthouse keeper rota for the winter.</p>')
      // A cursor this page did not issue is refused as CURSOR_INVALID.
      const malformed = await client.callTool({ name: 'nessie_tool_run_read', arguments: {
        name: 'nessie_doc_versions', arguments: { pageId: hit.id, cursor: 'abc' } } })
      assert.equal(malformed.isError, true)
      assert.equal(JSON.parse((malformed.content as Array<{ text: string }>)[0]!.text).code, 'CURSOR_INVALID')
    } finally {
      await Promise.allSettled([client.close(), server.close()])
    }
  })

  test('a versions cursor is sealed to the credential and page that issued it', async () => {
    const first = await run('nessie_doc_versions', 'ben:a', { pageId: pages.history.id })
    const cursor = first.nextCursor as string
    assert.ok(cursor)
    const second = await run('nessie_doc_versions', 'ben:a', { pageId: pages.history.id, cursor })
    assert.deepEqual((second.versions as Array<{ versionNumber: number }>).map((version) => version.versionNumber),
      [3, 2, 1])

    const base = contextFor('ben:a')
    const replay = async (overrides: Partial<McpToolContext>, pageId = pages.history.id) =>
      tool('nessie_doc_versions').run({ ...base, ...overrides }, { pageId, cursor })
    const otherCredential = { ...base.actorContext,
      actionContext: { ...base.actorContext.actionContext, agentCredentialId: randomUUID() } }
    for (const [who, overrides] of [
      ['another credential of Ben', { actorContext: otherCredential }],
      ['another server secret', { cursorSecret: 'another-deployment-secret' }],
    ] as const) {
      assert.deepEqual(await replay(overrides), { code: 'CURSOR_INVALID',
        error: 'That cursor is not one this list returned.', retryable: false }, who)
    }
    assert.deepEqual(await replay({}, pages.rota.id), { code: 'CURSOR_INVALID',
      error: 'That cursor is not one this list returned.', retryable: false }, 'another page')
    // Review finding 6: an arbitrary positive version number is no longer a cursor.
    for (const forged of ['4', '1', '999999999']) {
      assert.deepEqual(await tool('nessie_doc_versions').run(base, { pageId: pages.history.id, cursor: forged }),
        { code: 'CURSOR_INVALID', error: 'That cursor is not one this list returned.', retryable: false }, forged)
    }
    // Without the deployment secret or an agent credential, the tool refuses before reading.
    for (const overrides of [{ cursorSecret: undefined }, { actorContext: { ...base.actorContext,
      actionContext: { ...base.actorContext.actionContext, agentCredentialId: undefined } } }]) {
      assert.deepEqual(await tool('nessie_doc_versions').run({ ...base, ...overrides } as McpToolContext,
        { pageId: pages.history.id }), { error: 'Version history is unavailable on this connection.' })
    }
  })

  // A hybrid score carries a recency term computed at request time, and a sealed
  // cursor a fresh IV, so both are reduced to their facts; everything else must
  // be byte-identical.
  const withoutTimings = (key: string, value: unknown) => key === 'score' ? undefined : value
  const historyAt = async (seat: Seat) => {
    const first = await run('nessie_doc_versions', seat, { pageId: pages.history.id })
    const cursor = first.nextCursor as string
    return [
      first.versions,
      openDocVersionsCursor(contextFor(seat), pages.history.id, cursor),
      await run('nessie_doc_versions', seat, { pageId: pages.history.id, cursor }),
    ]
  }
  const snapshot = async (seats: readonly Seat[]) => JSON.parse(JSON.stringify(await Promise.all(seats.map(
    async (seat) => [
      await routeSearch(seat, { query: 'lighthouse' }),
      await routeSearch(seat, { query: 'lighthouse', limit: 2 }),
      await mcpSearch(seat, { query: 'lighthouse' }),
      await mcpSearch(seat, { query: 'lighthouse', limit: 2 }),
      await historyAt(seat),
    ])), withoutTimings))
  /** Six twins (three times the small page) that outscore every admitted hit. */
  const twins = async (spaceId: string, projectId: string, author: string, restrictTo?: string) => {
    const created: string[] = []
    for (let index = 0; index < 6; index += 1) {
      const page = await createDocument(spaceId, projectId, `Lighthouse twin ${index}`,
        '<p>Lighthouse lighthouse lighthouse lamp keeper rota budget lighthouse.</p>', author)
      if (restrictTo) {
        await prisma.knowledgePageVersionBasisScope.create({ data: { organizationId: ids.organization,
          versionId: page.latestVersion!.id, scopeType: 'user', scopeId: restrictTo } })
      }
      created.push(page.id)
    }
    return created
  }

  test('with team A selected, a page the person cannot read changes no result, order or cursor', async () => {
    // Twins in team B, in Pam's private space and behind Pam's own source.
    const seats: Seat[] = ['ben:a', 'sam:a', 'owen:a']
    const before = await snapshot(seats)
    const privateSpace = (await provider.createSpace({ organizationId: ids.organization, projectId: ids.projectA,
      teamId: ids.teamA, name: 'Pam private', visibility: 'private', createdBy: ids.pam })).id
    const hidden = [
      ...await twins(ids.spaceB, ids.projectB, ids.dev),
      ...await twins(privateSpace, ids.projectA, ids.pam),
      ...await twins(ids.spaceA, ids.projectA, ids.pam, ids.pam),
    ]
    assert.deepEqual(await snapshot(seats), before)
    // The twins do match: their own readers find them.
    assert.ok((await mcpSearch('pam:a', { query: 'lighthouse' })).some((hit) => hidden.includes(hit.id)))
    assert.ok((await mcpSearch('dev:b', { query: 'lighthouse' })).some((hit) => hidden.includes(hit.id)))
    // A missing page, another person's private page and a page behind a
    // source the reader lacks give one answer.
    for (const pageId of [randomUUID(), pages.notes.id, hidden.at(-1)!]) {
      assert.deepEqual(await run('nessie_doc_versions', 'owen:a', { pageId }), UNREACHABLE)
      assert.deepEqual(await run('nessie_doc_get', 'owen:a', { pageId, versionId: randomUUID() }), UNREACHABLE)
    }
  })

  test('with team B selected, a page the person cannot read changes no result, order or cursor', async () => {
    const seats: Seat[] = ['dev:b', 'owen:b']
    const before = await snapshot(seats)
    const hidden = await twins(ids.spaceA, ids.projectA, ids.ben)
    assert.deepEqual(await snapshot(seats), before)
    assert.ok((await mcpSearch('ben:a', { query: 'lighthouse' })).some((hit) => hidden.includes(hit.id)))
    // A sibling team's page answers as a missing one.
    for (const pageId of [randomUUID(), pages.lamp.id, hidden[0]!]) {
      assert.deepEqual(await run('nessie_doc_versions', 'owen:b', { pageId }), UNREACHABLE)
      assert.deepEqual(await run('nessie_doc_get', 'owen:b', { pageId, versionId: randomUUID() }), UNREACHABLE)
    }
  })

  test('each refusal has a matched allow and changes nothing', async () => {
    const unchanged = await effectFingerprint()
    const embedsBefore = embedCalls
    const query = `beacon ${randomUUID().slice(0, 8)}`
    const refuse = async (name: string, input: Record<string, unknown>, scopes: McpToolContext['scopes']) => {
      await assert.rejects(run(name, 'ben:a', input, { scopes }), McpScopeError)
    }

    // Scope: none, and the write scope alone.
    for (const scopes of [[], ['documents_write']] as McpToolContext['scopes'][]) {
      await refuse('nessie_doc_search', { query }, scopes)
      await refuse('nessie_doc_versions', { pageId: pages.rota.id }, scopes)
      await refuse('nessie_doc_get', { pageId: pages.rota.id, versionId: rotaVersions.published }, scopes)
    }
    // Policy: the search and read decisions refused for this call only.
    const denied = { checkPolicy: async () => ({ allowed: false, reasonCode: 'TEST_DENIED' }) }
    const refusal = { error: 'Knowledge base access denied: TEST_DENIED' }
    assert.deepEqual(await run('nessie_doc_search', 'ben:a', { query }, denied), refusal)
    assert.deepEqual(await run('nessie_doc_versions', 'ben:a', { pageId: pages.rota.id }, denied), refusal)
    assert.deepEqual(await run('nessie_doc_get', 'ben:a', { pageId: pages.rota.id,
      versionId: rotaVersions.published }, denied), refusal)
    // A version of another page, or none, is not this page's version.
    for (const versionId of [pages.lamp.latestVersion!.id, randomUUID()]) {
      assert.deepEqual(await run('nessie_doc_get', 'ben:a', { pageId: pages.rota.id, versionId }),
        VERSION_UNREACHABLE)
    }
    assert.equal(embedCalls, embedsBefore, 'no refused search embedded its query')
    assert.equal(await effectFingerprint(), unchanged)

    // Matched allows: the same calls with the scope and the policy restored.
    assert.deepEqual(await run('nessie_doc_search', 'ben:a', { query }), { hits: [] })
    assert.equal(embedCalls, embedsBefore + 1, 'only the admitted search embedded its query')
    assert.equal(((await run('nessie_doc_versions', 'ben:a', { pageId: pages.rota.id })).versions as unknown[])
      .length, 2)
    assert.equal(((await run('nessie_doc_get', 'ben:a', { pageId: pages.rota.id,
      versionId: rotaVersions.published })).version as { id: string }).id, rotaVersions.published)
    assert.equal(await effectFingerprint(), unchanged, 'reads write nothing')
  })

  test('version visibility follows publication and share changes in the same scope', async () => {
    // Sam's share revoked, then granted again with edit.
    assert.ok(await pageParity('sam:a', pages.notes.id), 'Sam reads the shared page as the route serves it')
    await prisma.knowledgePageShare.deleteMany({ where: { pageId: pages.notes.id, granteeUserId: ids.sam } })
    assert.equal(await versionsParity('sam:a', pages.notes.id), null)
    assert.equal(await pageParity('sam:a', pages.notes.id), null, 'and loses the page with the share')
    await prisma.knowledgePageShare.create({ data: { organizationId: ids.organization, pageId: pages.notes.id,
      spaceId: ids.myDocs, granteeUserId: ids.sam, grantedByUserId: ids.ben, access: 'edit' } })
    assert.equal((await versionsParity('sam:a', pages.notes.id))?.length, 2)
    assert.ok(await pageParity('sam:a', pages.notes.id))

    // Ben publishes the protected redraft: Pam loses the published words.
    await provider.publishPage({ organizationId: ids.organization, pageId: pages.rota.id, actorUserId: ids.ben })
    for (const seat of ['pam:a', 'sam:a', 'ben:a'] as const) await searchParity(seat, { query: 'lighthouse' })
    assert.ok(!(await mcpSearch('pam:a', { query: 'lighthouse' })).some((hit) => hit.id === pages.rota.id))
    assert.equal(await versionsParity('pam:a', pages.rota.id), null)
    assert.equal(await pageParity('pam:a', pages.rota.id), null, 'and with them the page')

    // Pam joins the protected roster: the whole history opens to her.
    await prisma.projectMember.create({ data: { projectId: ids.protectedProject, userId: ids.pam, role: 'member' } })
    assert.deepEqual(await versionsParity('pam:a', pages.rota.id), [rotaVersions.draft, rotaVersions.published])
    assert.equal(((await pageParity('pam:a', pages.rota.id))!.page as { title: string }).title, 'Keeper rota',
      'and the page in full')
    // Within team A's space: Pam now reads 18 twins plus three single mentions, more than one page of 20.
    const found = (await searchParity('pam:a', { query: 'lighthouse', spaceId: ids.spaceA }))
      .find((hit) => hit.id === pages.rota.id)
    assert.equal(found?.title, 'Keeper rota')
    assert.equal(await versionsParity('sam:a', pages.rota.id), null, 'Sam is still outside it')
  })
})
