import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { canUseTeamSection } from '@nessie/db'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { AddTaskDocumentLinkSchema, AuthorizedActionContextSchema, TaskDocumentLinkParamsSchema } from '@nessie/schemas'
import {
  createLivePersonDisplayResolver, isProjectAccessibleToUser, projectTaskVisibilityFor,
} from '@nessie/team-admin'

import { McpScopeError } from '../src/mcp/scopes.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../src/routes/knowledge-base-access.js'
import { registerTaskDocumentLinkRoutes } from '../src/routes/task-document-links.js'
import { checkPolicy } from '../src/services/policy.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { getTask } from '../src/services/tasks.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { createRouteHarness } from './task-activity-route-harness.js'

// Linking a document to a ticket from a paired program. The tool is an adapter
// over the route's whole contract, so these checks drive it through the MCP
// runner with the endpoint's section admission and the real ticket, policy,
// knowledge and link predicates, and read the result back through the route.
const dbTest = process.env.DATABASE_URL ? test : test.skip
const NAME = 'nessie_task_document_link_add'
const BOTH: AgentAccessScope[] = ['boards_write', 'documents_read']

const section = nessieMcpToolSections().find(({ tools }) => tools.some(({ name }) => name === NAME))
const tool = section?.tools.find(({ name }) => name === NAME)

test('the link tool is a Projects write with the route’s input schema', () => {
  assert.equal(section?.id, 'projects')
  assert.equal(section?.access, 'projects', 'the runner admits the Projects section before the tool runs')
  assert.equal(tool?.effect, 'write')
  assert.equal(tool?.inputSchema.taskId, TaskDocumentLinkParamsSchema.shape.taskId)
  assert.equal(tool?.inputSchema.pageId, AddTaskDocumentLinkSchema.shape.pageId)
  assert.deepEqual(Object.keys(tool?.inputSchema ?? {}).sort(), ['pageId', 'taskId'])
})

test('each missing scope refuses by name before anything is read', async () => {
  for (const [scopes, required] of [
    [[], 'boards_write'], [['documents_read', 'boards_read'], 'boards_write'],
    [['boards_write', 'boards_read', 'documents_write'], 'documents_read'],
  ] as [AgentAccessScope[], AgentAccessScope][]) {
    const context = { scopes, getTask: () => assert.fail('a refused call read the ticket') } as never
    await assert.rejects(() => tool!.run(context, { taskId: randomUUID(), pageId: randomUUID() }),
      (error: unknown) => error instanceof McpScopeError && error.required === required, scopes.join(','))
  }
})

type Outcome = { isError: boolean; body: Record<string, unknown> }

const world = async (prisma: PrismaClient) => {
  const provider = createNativeKnowledgeProvider(prisma)
  const h = await createRouteHarness(prisma, [(app, deps) =>
    registerTaskDocumentLinkRoutes(app, { ...deps, knowledgeProvider: provider })])
  const { organizationId, memberId: person, secondMemberId: other, projectId, taskId } = h.ids
  await seedDefaultPolicies(prisma, organizationId, person)
  const { teamId } = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, select: { teamId: true } })
  const teamA = teamId!
  // A ticket the person may read, because it is assigned to them, in a project they cannot change.
  const readOnlyProject = await prisma.project.create({ data: { name: `ro-${randomUUID()}`, organizationId,
    teamId: teamA } })
  await prisma.projectMember.create({ data: { projectId: readOnlyProject.id, userId: other } })
  const readOnlyTask = await prisma.task.create({ data: { organizationId, projectId: readOnlyProject.id,
    title: 'Assigned ticket', status: 'inbox', assigneeUserId: person } })
  // A sibling team the person belongs to, with its own ticket and handbook.
  const projectB = await prisma.project.create({ data: { name: `b-${randomUUID()}`, organizationId } })
  const teamB = (await prisma.team.create({ data: { name: `team-b-${randomUUID()}`, projectId: projectB.id } })).id
  await prisma.project.update({ where: { id: projectB.id }, data: { teamId: teamB } })
  await prisma.teamMember.create({ data: { teamId: teamB, userId: person, role: 'member' } })
  await prisma.projectMember.create({ data: { projectId: projectB.id, userId: person } })
  const taskB = await prisma.task.create({ data: { organizationId, projectId: projectB.id, title: 'B ticket',
    status: 'inbox' } })
  const space = async (name: string, data: { projectId: string; teamId: string; owner?: string }) =>
    (await prisma.knowledgeSpace.create({ data: { organizationId, name, projectId: data.projectId,
      teamId: data.teamId, visibility: data.owner ? 'private' : 'organization', userId: data.owner ?? null,
      createdBy: data.owner ?? person } })).id
  const page = async (spaceId: string, title: string, author = person) => (await provider.createPage({
    organizationId, spaceId, title, authorId: author, authorType: 'user', createdBy: author })).id
  const handbook = await space('Handbook', { projectId, teamId: teamA })
  const spaces = {
    handbook, handbookB: await space('B handbook', { projectId: projectB.id, teamId: teamB }),
    restricted: await space('Their notes', { projectId, teamId: teamA, owner: other }),
    mine: await space('My notes', { projectId, teamId: teamA, owner: person }),
  }

  const authority = createLocalHumanAuthorityFixture(prisma)
  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider } as unknown as KnowledgeRouteDeps)
  const personDisplays = createLivePersonDisplayResolver()
  const announced: unknown[] = []
  const contextFor = async (team: string, scopes: AgentAccessScope[] = BOTH): Promise<McpToolContext> => {
    const viewer = { isOrganizationAdmin: false, organizationId, teamId: team, userId: person }
    return {
      actorContext: await authority.prepare(AuthorizedActionContextSchema.parse({
        actionContext: { requestId: randomUUID() },
        actor: { actorId: person, actorType: 'user', roles: ['member'] },
        tenant: { organizationId, projectId, teamId: team },
      })),
      scopes, prisma, spreadsheet: null, personDisplays, humanAuthority: authority.humanAuthority,
      encryptionKeyRing: { activeVersion: 'test', keys: { test: 'mcp-task-document-link-root' } },
      checkPolicy: (client, actor, resourceType, action) => checkPolicy(client, actor, resourceType, action),
      getTask: async (id) => getTask(prisma, id, organizationId, await projectTaskVisibilityFor(prisma, viewer),
        person, undefined, personDisplays) as never,
      isProjectAccessibleToActor: async (_actor, id) => isProjectAccessibleToUser(prisma, viewer, id),
      knowledge: { buildDisclosureViewer: access.buildDisclosureViewer, buildViewer: access.buildViewer,
        filterReadablePages: access.filterReadablePages, provider: access.provider },
      realtime: { publishWs: async (_scopes, input) => { announced.push(input); return {} as never } },
      taskEventOrigin: { kind: 'token', keyId: 'paired-program' },
    }
  }
  // The endpoint's runner: section admission for the selected team, then the tool.
  const call = async (context: McpToolContext, args: Record<string, unknown>): Promise<Outcome> => {
    const server = buildNessieMcpServer({ teams: [], contextIn: async (_team, requested) =>
      requested && !await canUseTeamSection(prisma, context.actorContext, requested)
        ? { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to this section in the selected team.' }
        : { context } })
    const client = new Client({ name: 'task-document-link', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    try {
      await server.connect(service)
      await client.connect(caller)
      const result = await client.callTool({ name: 'nessie_tool_run_write',
        arguments: { name: NAME, arguments: args } })
      const [first] = result.content as { text: string }[]
      return { isError: result.isError === true, body: JSON.parse(first!.text) as Record<string, unknown> }
    } finally {
      await client.close()
      await server.close()
    }
  }
  const effects = async () => ({
    links: await prisma.taskDocumentLink.count({ where: { task: { organizationId } } }),
    audits: await prisma.auditLog.count({ where: { organizationId, action: 'kb.page.ticket_linked' } }),
    announced: announced.length,
  })
  return { h, person, other, teamA, teamB, taskA: taskId, readOnlyTask: readOnlyTask.id, taskB: taskB.id,
    projectId, spaces, page, contextFor, call, effects, announced, close: h.close }
}

type World = Awaited<ReturnType<typeof world>>

dbTest('an editable ticket and a readable page give one link and one audit record, retries included', async () => {
  const prisma = new PrismaClient()
  const w = await world(prisma)
  try {
    const pageId = await w.page(w.spaces.handbook, 'Release guide')
    const context = await w.contextFor(w.teamA)
    const first = await w.call(context, { taskId: w.taskA, pageId })
    assert.equal(first.isError, false, JSON.stringify(first.body))
    assert.deepEqual(first.body, { status: 'linked', linked: true, taskId: w.taskA, pageId })
    const retry = await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId })
    assert.equal(retry.body.status, 'linked', 'a retry answers as the first call did')
    assert.equal(await prisma.taskDocumentLink.count({ where: { taskId: w.taskA, pageId } }), 1)
    const audits = await prisma.auditLog.findMany({ where: { resourceId: w.taskA, action: 'kb.page.ticket_linked' } })
    assert.equal(audits.length, 1)
    // The person who approved the credential owns the link and the audit record.
    assert.equal(audits[0]!.actorId, w.person)
    assert.equal(audits[0]!.actorType, 'user')
    assert.equal(audits[0]!.requestId, context.actorContext.actionContext.requestId)
    assert.deepEqual(audits[0]!.metadata, { documentLinked: pageId })
    const row = await prisma.taskDocumentLink.findUniqueOrThrow({
      where: { taskId_pageId: { taskId: w.taskA, pageId } } })
    assert.equal(row.createdBy, w.person)
    assert.ok(w.announced.length >= 1)
    assert.deepEqual(w.announced[0], { event: 'task.activity', data: { taskId: w.taskA, projectId: w.projectId, changes: ['documents'] } })
    // Read back fresh through the app's own route.
    w.h.as(w.person)
    const listed = await w.h.app.inject({ method: 'GET', url: `/api/knowledge-base/tasks/${w.taskA}/links` })
    assert.equal(listed.statusCode, 200, listed.body)
    const rows = listed.json().data as { pageId: string; page: { title: string } | null }[]
    assert.deepEqual(rows.map((entry) => [entry.pageId, entry.page?.title]), [[pageId, 'Release guide']])
  } finally { await w.close(); await prisma.$disconnect() }
})

/** Assert a refusal writes no link, audit record or event, then add a link successfully in the same run. */
const besideAnAdd = (w: World) => async (
  label: string, refuse: () => Promise<Outcome>, expected: Record<string, unknown>,
) => {
  const before = await w.effects()
  const refused = await refuse()
  assert.equal(refused.isError, true, `${label}: ${JSON.stringify(refused.body)}`)
  for (const [key, value] of Object.entries(expected)) assert.equal(refused.body[key], value, label)
  assert.deepEqual(await w.effects(), before, `${label} wrote a link, an audit record or an event`)
  const pageId = await w.page(w.spaces.handbook, `${label} allow`)
  const allowed = await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId })
  assert.equal(allowed.body.status, 'linked', `${label}: the matched add failed: ${JSON.stringify(allowed.body)}`)
  assert.deepEqual(await w.effects(), { links: before.links + 1, audits: before.audits + 1,
    announced: before.announced + 1 }, `${label}: the matched add`)
}

dbTest('a restricted page, a read-only ticket and the sibling team write nothing', async () => {
  const prisma = new PrismaClient()
  const w = await world(prisma)
  try {
    const beside = besideAnAdd(w)
    const readable = await w.page(w.spaces.handbook, 'Readable')
    await beside('restricted page', async () => w.call(await w.contextFor(w.teamA), { taskId: w.taskA,
      pageId: await w.page(w.spaces.restricted, 'Their plan', w.other) }), { code: 'TASK_DOCUMENT_DOCUMENT_NOT_FOUND' })
    await beside('read-only ticket', async () => w.call(await w.contextFor(w.teamA),
      { taskId: w.readOnlyTask, pageId: readable }), { code: 'TASK_DOCUMENT_READ_ONLY' })
    await beside('sibling-team ticket', async () => w.call(await w.contextFor(w.teamA),
      { taskId: w.taskB, pageId: readable }), { code: 'TASK_DOCUMENT_NOT_FOUND' })
    const pageB = await w.page(w.spaces.handbookB, 'B guide')
    await beside('sibling-team page', async () => w.call(await w.contextFor(w.teamA),
      { taskId: w.taskA, pageId: pageB }), { code: 'TASK_DOCUMENT_DOCUMENT_NOT_FOUND' })
    // The sibling team's ticket and page are real: selecting that team links them.
    const own = await w.call(await w.contextFor(w.teamB), { taskId: w.taskB, pageId: pageB })
    assert.equal(own.body.status, 'linked', JSON.stringify(own.body))
  } finally { await w.close(); await prisma.$disconnect() }
})

dbTest('each missing scope, a closed Projects section and the knowledge policy write nothing', async () => {
  const prisma = new PrismaClient()
  const w = await world(prisma)
  try {
    const beside = besideAnAdd(w)
    const readable = await w.page(w.spaces.handbook, 'Readable')
    await beside('missing boards_write', async () => w.call(await w.contextFor(w.teamA,
      ['boards_read', 'documents_read']), { taskId: w.taskA, pageId: readable }), { scope: 'boards_write' })
    await beside('missing documents_read', async () => w.call(await w.contextFor(w.teamA,
      ['boards_write', 'boards_read']), { taskId: w.taskA, pageId: readable }), { scope: 'documents_read' })
    await beside('Projects section closed', async () => {
      const rule = { teamId: w.teamA, subject: '', section: 'projects' }
      await prisma.teamSectionRule.create({ data: { ...rule, allowed: false } })
      try { return await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId: readable }) }
      finally { await prisma.teamSectionRule.delete({ where: { teamId_subject_section: rule } }) }
    }, { code: 'TEAM_SECTION_DENIED' })
    await beside('knowledge policy', async () => {
      const rule = await prisma.policyRule.create({ data: { organizationId: w.h.ids.organizationId,
        scope: 'organization', scopeId: w.h.ids.organizationId, resourceType: 'knowledge_page', action: 'view',
        effect: 'deny', priority: 100, createdBy: w.person,
        bindings: { create: { actorType: 'user', actorId: w.person } } } })
      try { return await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId: readable }) }
      finally { await prisma.policyRule.delete({ where: { id: rule.id } }) }
    }, { code: 'POLICY_DENIED' })
  } finally { await w.close(); await prisma.$disconnect() }
})

dbTest('copy_required hands over to the person and provisions only the project Documents space', async () => {
  const prisma = new PrismaClient()
  const w = await world(prisma)
  try {
    const organizationId = w.h.ids.organizationId
    const pageId = await w.page(w.spaces.mine, 'My draft')
    const snapshot = async () => ({
      ...await w.effects(),
      allAudits: await prisma.auditLog.count({ where: { organizationId } }),
      pages: await prisma.knowledgePage.count({ where: { organizationId } }),
      shares: await prisma.knowledgePageShare.count({ where: { organizationId } }),
      spaces: await prisma.knowledgeSpace.findMany({ where: { organizationId }, select: { id: true },
        orderBy: { id: 'asc' } }),
      journal: await prisma.knowledgeChangeJournal.findMany({ where: { organizationId },
        select: { spaceId: true, kind: true, pageId: true }, orderBy: { seq: 'asc' } }),
    })
    const before = await snapshot()
    const first = await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId })
    assert.equal(first.isError, false, JSON.stringify(first.body))
    assert.equal(first.body.status, 'copy_required')
    assert.equal(first.body.linked, false)
    assert.match(String(first.body.personStep), /Link document or folder.*Make a copy/)
    const after = await snapshot()
    // Allowed: the shared command provisions the project's Documents space when it has none, and journals it.
    const documents = await prisma.knowledgeSpace.findMany({ where: { organizationId, projectId: w.projectId,
      metadata: { path: ['projectDocuments'], equals: true } }, select: { id: true } })
    assert.equal(documents.length, 1)
    assert.deepEqual(after.spaces.map(({ id }) => id).sort(), [...before.spaces.map(({ id }) => id),
      documents[0]!.id].sort())
    assert.deepEqual(after.journal, [...before.journal,
      { spaceId: documents[0]!.id, kind: 'space_updated', pageId: null }])
    // Nothing else: no link, audit record, event, page, copy or share.
    const unchanged = ({ spaces: _spaces, journal: _journal, ...rest }: typeof before) => rest
    assert.deepEqual(unchanged(after), unchanged(before))
    const again = await w.call(await w.contextFor(w.teamA), { taskId: w.taskA, pageId })
    assert.equal(again.body.status, 'copy_required')
    assert.deepEqual(await snapshot(), after, 'asking again changes nothing')
  } finally { await w.close(); await prisma.$disconnect() }
})
