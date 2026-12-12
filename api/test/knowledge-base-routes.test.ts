import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  KnowledgeConflictError,
  KnowledgePageRevisionConflictError,
  type CreatePageInput,
  type UpdatePageInput,
  KnowledgePageRecord,
  KnowledgeProvider,
  KnowledgeSpaceRecord,
} from '@nessie/knowledge'
import {
  canManageKnowledgeSpaceAccess,
} from '../src/routes/knowledge-base-access.js'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const userId = '00000000-0000-4000-8000-000000000003'
const spaceId = '00000000-0000-4000-8000-000000000004'
const pageId = '00000000-0000-4000-8000-000000000005'
const versionId = '00000000-0000-4000-8000-000000000006'
// The selected team, which holds the test project.
const teamId = '00000000-0000-4000-8000-000000000007'

const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId, projectId, teamId: teamId as never },
  actionContext: { requestId: 'req-kb-test' },
}

const policyRow = (effect: 'allow' | 'deny') => ({
  id: `00000000-0000-4000-8000-0000000000${effect === 'allow' ? '10' : '11'}`,
  scope: 'organization',
  scopeId: organizationId,
  resourceType: 'knowledge_page',
  action: 'create',
  effect,
  priority: 10,
  conditions: null,
  actorType: 'role',
  actorId: '*',
})

const makeSpace = (input: Partial<KnowledgeSpaceRecord> = {}): KnowledgeSpaceRecord => ({
  id: spaceId,
  name: 'Engineering',
  description: null,
  metadata: null,
  writeRestricted: false,
  memberUserIds: [],
  memberAgentIds: [],
  ownerAgentId: null,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: userId,
  deletedAt: null,
  createdAt: '2026-05-31T10:00:00.000Z',
  updatedAt: '2026-05-31T10:00:00.000Z',
  ...input,
})

const makePage = (input: Partial<KnowledgePageRecord> = {}): KnowledgePageRecord => ({
  id: pageId,
  spaceId,
  title: 'Runbook',
  summary: null,
  metadata: null,
  parentPageId: null,
  position: 0,
  status: 'draft',
  labels: ['ops'],
  latestVersion: {
    id: versionId,
    pageId,
    versionNumber: 1,
    body: '# Runbook',
    bodyRef: null,
    authorType: 'user',
    authorId: userId,
    changeComment: null,
    createdAt: '2026-05-31T10:00:00.000Z',
    basisScopes: [],
    disclosureSources: [],
  },
  publishedVersion: null,
  publishedVersionId: null,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: userId,
  deletedAt: null,
  createdAt: '2026-05-31T10:00:00.000Z',
  updatedAt: '2026-05-31T10:00:00.000Z',
  ...input,
})

const versionConflictError = () =>
  new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`page_id`,`version_number`)',
    {
      clientVersion: 'test',
      code: 'P2002',
      meta: { target: ['page_id', 'version_number'] },
    },
  )

const makeProvider = (
  calls: string[],
  overrides: Partial<KnowledgeProvider> = {},
): KnowledgeProvider => {
  const provider: KnowledgeProvider = {
    id: 'test',
    kind: 'first_party',
    capabilities: {
      canWrite: true,
      canIncrementalSync: false,
      supportsNativeSearch: true,
      supportsServerSideACL: true,
      supportsVersionHistory: true,
      supportsHierarchicalPages: true,
      supportsDeterministicSearch: true,
    },
    archivePage: async () => null,
    archiveSpace: async () => null,
    createPage: async () => {
      calls.push('createPage')
      return makePage()
    },
    createSpace: async () => {
      calls.push('createSpace')
      return makeSpace()
    },
    getPage: async () => makePage(),
    getSpace: async () => makeSpace(),
    listPages: async () => [],
    listPageSummaries: async () => [],
    listRecentPages: async () => [],
    listSpaces: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    listVersions: async () => [makePage().latestVersion]
      .filter((version): version is NonNullable<typeof version> => version !== null),
    movePage: async () => null,
    publishPage: async () => null,
    restoreVersion: async () => null,
    searchPages: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    updatePage: async () => null,
    updateSpace: async () => null,
  }
  return { ...provider, ...overrides }
}

const makeApp = (
  effect: 'allow' | 'deny' | 'owner-only',
  providerOverrides: Partial<KnowledgeProvider> = {},
  actorContextOverride: AuthorizedActionContext = actorContext,
  visibleAgentIds: string[] = [],
  publication: {
    agent?: { id: string; ownerUserId: string; teamId: string }
    agentPolicy?: { effect: 'allow' | 'deny'; conditions: { requiresApproval: boolean } | null }
    isCore?: boolean
  } = {},
) => {
  const auditLogs: Array<Record<string, unknown>> = []
  const calls: string[] = []
  // The ranked document search reads the database through the shared search,
  // not the provider: its queries are recorded here and find nothing.
  const documentSearches: Prisma.Sql[] = []
  const prisma = {
    $queryRaw: async (query: Prisma.Sql) => {
      if (/knowledge_page_chunks|FROM knowledge_pages p/.test(query.sql)) {
        documentSearches.push(query)
        return []
      }
      if (effect !== 'owner-only') return [policyRow(effect)]
      const { agent, agentPolicy } = publication
      if (agent && agentPolicy && query.values.includes(agent.id)) {
        return [{ ...policyRow(agentPolicy.effect), ...agentPolicy, scope: 'agent', scopeId: agent.id }]
      }
      return [{ ...policyRow('allow'), actorId: 'owner' }]
    },
    // The hash-chain audit writer takes a pg advisory lock + reads the chain tip.
    $executeRaw: async () => 0,
    $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data)
      },
      // The hash-chain audit writer reads the current chain tip first.
      findFirst: async () => null,
    },
    // The per-space access layer (loadSpaceViewer) resolves the caller's project
    // memberships; the actor is a member of the space's project.
    projectMember: {
      findMany: async () => [{ projectId }],
    },
    project: { findMany: async () => [{ id: projectId }] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ id: actorContextOverride.actor.actorId, uoaSub: null }) },
    // The live local membership is the role authority, so it serves the role
    // each test's actor holds.
    organizationMember: {
      findFirst: async () => ({
        id: 'member-1',
        role: actorContextOverride.actor.roles?.includes('owner') ? 'owner' : 'member',
      }),
    },
    channelMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    // A page mutation first asks whether the page is an agent core document;
    // none of these fixture pages are.
    agentCoreDocument: {
      findUnique: async () => publication.isCore ? { agentId: publication.agent?.id, role: 'identity' } : null,
    },
    agent: {
      findMany: async () => visibleAgentIds.map((id) => ({ id })),
      findFirst: async ({ where }: { where: Prisma.AgentWhereInput }) => {
        const agent = publication.agent
        return agent && agent.id === where.id && agent.teamId === where.teamId
          && agent.ownerUserId === where.ownerUserId ? { id: agent.id } : null
      },
    },
    agentBinding: {
      findMany: async () => [],
    },
    knowledgeSpace: { findMany: async () => [] },
    knowledgeSpaceMember: {
      findMany: async () => [],
    },
    // A project-body release a ranked search would validate before its arms.
    disclosureGrant: { findMany: async () => [] },
  } as unknown as PrismaClient
  const app = Fastify({ logger: false })
  registerKnowledgeBaseRoutes(app, {
    prisma,
    knowledgeProvider: makeProvider(calls, providerOverrides),
    requireActorContext: () => actorContextOverride,
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  return { app, auditLogs, calls, documentSearches }
}

test('knowledge routes deny before provider mutation when policy denies', async () => {
  const { app, auditLogs, calls } = makeApp('deny')
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/spaces/${spaceId}/pages`,
    payload: { title: 'Runbook', body: '# Runbook', projectId },
  })

  assert.equal(response.statusCode, 403)
  assert.deepEqual(calls, [])
  assert.deepEqual(auditLogs, [])
  await app.close()
})

test('knowledge page creation emits audit and provenance envelope', async () => {
  const { app, auditLogs, calls } = makeApp('allow')
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/spaces/${spaceId}/pages`,
    payload: { title: 'Runbook', body: '# Runbook', labels: ['ops'], projectId },
  })

  assert.equal(response.statusCode, 201)
  assert.deepEqual(calls, ['createPage'])
  assert.equal(auditLogs.length, 1)
  assert.equal(auditLogs[0]?.['action'], 'kb.page.created')
  assert.equal(auditLogs[0]?.['resourceType'], 'knowledge_page')

  const payload = response.json() as { data: Record<string, unknown> }
  assert.equal(payload.data['sourceRef'], `kb://first-party/pages/${pageId}/versions/${versionId}`)
  assert.deepEqual(payload.data['policyChainTrace'], [
    'decision:ALLOWED',
    'source:organization:00000000-0000-4000-8000-000000000001/allow',
    'rule:00000000-0000-4000-8000-000000000010',
  ])
  await app.close()
})

test('a direct page read does not bypass a retained private historical version', async () => {
  const latest = makePage().latestVersion
  assert.ok(latest)
  const privateHistorical = {
    ...latest,
    basisScopes: [{ scopeId: '00000000-0000-4000-8000-000000000009', scopeType: 'channel' }],
    id: '00000000-0000-4000-8000-000000000008',
    versionNumber: 2,
  }
  const { app } = makeApp('allow', {
    getPage: async () => makePage({ latestVersion: { ...latest, versionNumber: 3 } }),
    listVersions: async () => [privateHistorical, { ...latest, versionNumber: 3 }],
  })

  const response = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/pages/${pageId}`,
  })

  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error.code, 'POLICY_DENIED')
  await app.close()
})

test('knowledge routes derive page authorType from actor context, not request body', async () => {
  const authorTypes: CreatePageInput['authorType'][] = []
  const { app } = makeApp('allow', {
    createPage: async (input) => {
      authorTypes.push(input.authorType)
      return makePage({
        latestVersion: makePage().latestVersion
          ? { ...makePage().latestVersion, authorType: input.authorType }
          : null,
      })
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/spaces/${spaceId}/pages`,
    payload: {
      title: 'Runbook',
      body: '# Runbook',
      authorType: 'agent',
      projectId,
    },
  })

  assert.equal(response.statusCode, 201)
  assert.deepEqual(authorTypes, ['user'])
  await app.close()
})

test('knowledge page creation rejects a project other than its destination space project', async () => {
  const { app, calls } = makeApp('allow')
  const otherProjectId = '00000000-0000-4000-8000-0000000000b1'
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/spaces/${spaceId}/pages`,
    payload: { title: 'Runbook', body: '# Runbook', projectId: otherProjectId },
  })

  assert.equal(response.statusCode, 400)
  assert.equal(response.json().error.code, 'KNOWLEDGE_PAGE_INVALID')
  assert.deepEqual(calls, [])
  await app.close()
})

test('knowledge page move forwards If-Match as its expected revision', async () => {
  let moveInput: Record<string, unknown> | null = null
  const { app } = makeApp('allow', {
    movePage: async (input) => {
      moveInput = input
      return makePage()
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/pages/${pageId}/move`,
    headers: { 'if-match': '"7"' },
    payload: { parentPageId: null, position: 0 },
  })

  assert.equal(response.statusCode, 200)
  assert.equal(moveInput?.['expectedRevision'], 7)
  await app.close()
})

test('knowledge page listing verifies the space before listing pages', async () => {
  const { app, calls } = makeApp('allow', {
    getSpace: async () => null,
    listPages: async () => {
      calls.push('listPages')
      return []
    },
  })
  const response = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/spaces/${spaceId}/pages`,
  })

  assert.equal(response.statusCode, 404)
  assert.deepEqual(calls, [])
  await app.close()
})

test('Finder summary route uses its typed provider read after the space gate, without full history reads', async () => {
  const { app, calls } = makeApp('allow', {
    listPages: async () => { throw new Error('Finder must not hydrate full pages') },
    listVersions: async () => { throw new Error('Finder must not hydrate history') },
    listPageSummaries: async (input) => {
      assert.equal(input.spaceId, spaceId)
      calls.push('listPageSummaries')
      const page = makePage({ kind: 'document', revision: 0, taskId: null })
      return [{ ...page, latestVersion: page.latestVersion ? { ...page.latestVersion,
        body: null, bodyRef: null, changeComment: null, attachmentId: null, sourceContentHash: null,
      } : null, childPageIds: [] }]
    },
  })
  const response = await app.inject({ method: 'GET',
    url: `/api/knowledge-base/spaces/${spaceId}/page-summaries` })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(calls, ['listPageSummaries'])
  const page = response.json().data[0]
  assert.equal(page.id, pageId)
  assert.equal(page.latestVersion.body, null)
  assert.equal('basisScopes' in page.latestVersion, false, 'internal authority metadata does not cross the wire')
  await app.close()
})

test('Finder invalid internal output is 500 while malformed input remains 400', async t => {
  let summaryReads = 0
  const { app } = makeApp('allow', {
    listPageSummaries: async () => {
      summaryReads += 1
      return [{ ...makePage(), title: null } as never]
    },
  })
  t.after(() => app.close())
  registerApiErrorHandler(app)
  const url = `/api/knowledge-base/spaces/${spaceId}/page-summaries`
  const malformed = await app.inject({ method: 'GET', url: `${url}?includeArchived=invalid` })
  assert.equal(malformed.statusCode, 400)
  assert.equal(malformed.json().error.code, 'VALIDATION_ERROR')
  assert.equal(summaryReads, 0, 'invalid input never reaches the provider')
  const internal = await app.inject({ method: 'GET', url })
  assert.equal(internal.statusCode, 500)
  assert.equal(internal.json().error.code, 'INTERNAL_ERROR')
  assert.equal(internal.body.includes('title'), false, 'internal schema details do not leak')
  assert.equal(summaryReads, 1)
})

test('Finder summaries refuse a missing space before querying any page metadata', async () => {
  const { app, calls } = makeApp('allow', {
    getSpace: async () => null,
    listPageSummaries: async () => { calls.push('summary'); return [] },
  })
  const response = await app.inject({ method: 'GET',
    url: `/api/knowledge-base/spaces/${spaceId}/page-summaries` })
  assert.equal(response.statusCode, 404)
  assert.deepEqual(calls, [])
  await app.close()
})

test('knowledge publish maps archived page conflicts to a clean 409', async () => {
  const { app } = makeApp('allow', {
    publishPage: async () => {
      throw new KnowledgeConflictError('Archived pages are read-only')
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/pages/${pageId}/publish`,
    payload: { expectedVersionId: '00000000-0000-4000-8000-000000000022' },
  })
  const payload = response.json() as { error: { code: string; message: string } }

  assert.equal(response.statusCode, 409)
  assert.equal(payload.error.code, 'KNOWLEDGE_MUTATION_CONFLICT')
  assert.equal(payload.error.message, 'Archived pages are read-only')
  await app.close()
})

test('human publication requires the displayed version and passes that exact version to the writer', async () => {
  const expectedVersionId = '00000000-0000-4000-8000-000000000022'
  const published: string[] = []
  const { app } = makeApp('allow', { publishPage: async input => {
    published.push(input.expectedVersionId!)
    return makePage({ status: 'published' })
  } })
  const omitted = await app.inject({ method: 'POST', url: `/api/knowledge-base/pages/${pageId}/publish` })
  assert.equal(omitted.statusCode, 400)
  assert.deepEqual(published, [])
  const pinned = await app.inject({ method: 'POST', url: `/api/knowledge-base/pages/${pageId}/publish`,
    payload: { expectedVersionId } })
  assert.equal(pinned.statusCode, 200)
  assert.deepEqual(published, [expectedVersionId])
  await app.close()
})

test('a member can publish their agent’s ordinary document by default', async (t) => {
  const agentId = '00000000-0000-4000-8000-000000000008'
  const member = { ...actorContext, actor: { ...actorContext.actor, roles: ['member'] } }
  const agent = { id: agentId, ownerUserId: userId, teamId }

  for (const scenario of [
    { name: 'owner', allowed: true, publication: { agent } },
    { name: 'other notebook editor', allowed: false, publication: { agent: { ...agent, ownerUserId: versionId } } },
    { name: 'owner with another team selected', allowed: false, publication: { agent: { ...agent, teamId: projectId } } },
    { name: 'owner of a core document', allowed: false, publication: { agent, isCore: true } },
    { name: 'explicit agent policy deny', allowed: false, publication: { agent,
      agentPolicy: { effect: 'deny' as const, conditions: null } } },
    { name: 'required approval', allowed: false, publication: { agent,
      agentPolicy: { effect: 'allow' as const, conditions: { requiresApproval: true } } } },
  ]) {
    await t.test(scenario.name, async (subtest) => {
      const versions: unknown[] = []
      const { app } = makeApp('owner-only', {
        getSpace: async () => makeSpace({ ownerAgentId: agentId }),
        getPage: async () => makePage({ revision: 3 }),
        publishPage: async (input) => {
          versions.push([input.expectedVersionId, input.expectedRevision])
          return makePage({ status: 'published', publishedVersionId: versionId })
        },
      }, member, [agentId], scenario.publication)
      subtest.after(() => app.close())
      const response = await app.inject({
        method: 'POST', url: `/api/knowledge-base/pages/${pageId}/publish`,
        payload: { expectedVersionId: versionId },
      })
      assert.equal(response.statusCode, scenario.allowed ? 200 : 403, response.body)
      assert.deepEqual(versions, scenario.allowed ? [[versionId, 3]] : [])
    })
  }
})

test('knowledge publish rejects an agent actor before touching policy or the provider', async () => {
  const agentActorContext: AuthorizedActionContext = {
    actor: { actorType: 'agent', actorId: '00000000-0000-4000-8000-000000000099', roles: [] },
    tenant: { organizationId, projectId, teamId: teamId as never },
    actionContext: { requestId: 'req-kb-agent-publish' },
  }
  const { app, calls } = makeApp('allow', {
    publishPage: async () => {
      calls.push('publishPage')
      return makePage({ status: 'published' })
    },
  }, agentActorContext)
  const response = await app.inject({
    method: 'POST',
    url: `/api/knowledge-base/pages/${pageId}/publish`,
  })
  const payload = response.json() as { error: { code: string } }

  assert.equal(response.statusCode, 403)
  assert.equal(payload.error.code, 'POLICY_DENIED')
  assert.deepEqual(calls, [])
  await app.close()
})

test('knowledge search falls back to keyword mode when there is no query text', async () => {
  const searchCalls: string[] = []
  const { app, documentSearches } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: {},
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(searchCalls, ['searchPages'])
  assert.deepEqual(documentSearches, [])
  await app.close()
})

test('knowledge search uses the shared ranked search by default when a query is present', async () => {
  const searchCalls: string[] = []
  const { app, documentSearches } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook' },
  })

  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(searchCalls, [])
  // No model client: the words arm alone, every word a prefix, read in the documents' configuration.
  assert.equal(documentSearches.length, 1)
  assert.match(documentSearches[0]!.sql, /to_tsquery\('english'/)
  assert.ok(documentSearches[0]!.values.includes('runbook:*'))
  await app.close()
})

test('knowledge search honors an explicit keyword mode even with a query present', async () => {
  const searchCalls: string[] = []
  const { app, documentSearches } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook', mode: 'keyword' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(searchCalls, ['searchPages'])
  assert.deepEqual(documentSearches, [])
  await app.close()
})

test('an autosaving editor states its intent, records changes only, and reloads on a stale revision', async () => {
  const intents: Array<UpdatePageInput['versionIntent'] | 'absent'> = []
  let nextRevision = 3
  const { app, auditLogs } = makeApp('allow', {
    getPage: async () => makePage({ revision: 3 }),
    updatePage: async (_pageId, input) => {
      if (input.expectedRevision === 1) throw new KnowledgePageRevisionConflictError(3)
      intents.push(input.versionIntent ?? 'absent')
      assert.equal('version' in input, false, 'the wire flag never reaches the writer')
      return makePage({ revision: nextRevision })
    },
  })
  const patch = (payload: Record<string, unknown>, ifMatch = '"3"') => app.inject({
    method: 'PATCH', url: `/api/knowledge-base/pages/${pageId}`, headers: { 'if-match': ifMatch }, payload,
  })

  assert.equal((await patch({ body: '# Same', version: false })).statusCode, 200)
  assert.equal(auditLogs.length, 0, 'an autosave that changed nothing records nothing')
  nextRevision = 4
  assert.equal((await patch({ body: '# Typed', version: false })).statusCode, 200)
  assert.equal((await patch({ body: '# Typed', version: true })).statusCode, 200)
  assert.equal((await patch({ title: 'Renamed' })).statusCode, 200)
  assert.deepEqual(intents, ['autosave', 'autosave', 'version', 'absent'])
  assert.equal(auditLogs.filter((entry) => entry['action'] === 'kb.page.updated').length, 3)

  const stale = await patch({ body: '# Stale', version: false }, '"1"')
  assert.equal(stale.statusCode, 409)
  const refusal = stale.json() as { error: { details?: { currentRevision?: number } } }
  assert.equal(refusal.error.details?.currentRevision, 3)
  await app.close()
})

test('knowledge mutations map Prisma unique conflicts without leaking constraint text', async () => {
  const { app } = makeApp('allow', {
    updatePage: async () => {
      throw versionConflictError()
    },
  })
  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/pages/${pageId}`,
    payload: { body: '# Updated' },
  })
  const payload = response.json() as { error: { code: string; message: string } }

  assert.equal(response.statusCode, 409)
  assert.equal(payload.error.code, 'KNOWLEDGE_MUTATION_CONFLICT')
  assert.equal(payload.error.message, 'Knowledge base mutation conflict')
  assert.equal(payload.error.message.includes('page_id'), false)
  await app.close()
})

test('a plain writer cannot widen a shared space, raise its sensitivity, or edit membership', async () => {
  const calls: string[] = []
  const memberContext: AuthorizedActionContext = {
    ...actorContext,
    actor: { ...actorContext.actor, roles: ['member'] },
  }
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: '00000000-0000-4000-8000-000000000099',
    }),
    updateSpace: async () => {
      calls.push('updateSpace')
      return makeSpace()
    },
  }, memberContext)

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: {
      memberUserIds: [userId],
      sensitivityTier: 'sensitive',
      visibility: 'organization',
      writeRestricted: true,
    },
  })

  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error.code, 'POLICY_DENIED')
  assert.match(response.json().error.message, /SPACE_ADMIN_REQUIRED/)
  assert.deepEqual(calls, [])
  await app.close()
})

test('agents cannot initiate knowledge space access changes', () => {
  const agentContext: AuthorizedActionContext = {
    actor: { actorType: 'agent', actorId: '00000000-0000-4000-8000-000000000099', roles: [] },
    tenant: { organizationId, projectId, teamId: teamId as never },
    actionContext: { requestId: 'req-kb-agent-access' },
  }

  assert.equal(
    canManageKnowledgeSpaceAccess(makeSpace({ createdBy: agentContext.actor.actorId }), agentContext),
    false,
  )
})

test('a plain writer may still edit non-administrative space details', async () => {
  const calls: string[] = []
  const memberContext: AuthorizedActionContext = {
    ...actorContext,
    actor: { ...actorContext.actor, roles: ['member'] },
  }
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: '00000000-0000-4000-8000-000000000099',
    }),
    updateSpace: async (_organizationId, _spaceId, input) => {
      calls.push(input.name ?? '')
      return makeSpace({ name: input.name ?? 'Engineering' })
    },
  }, memberContext)

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: { name: 'Platform' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(calls, ['Platform'])
  await app.close()
})

test('an entitled administrator can reverse writeRestricted on an agent home they can read', async () => {
  const calls: Array<Record<string, unknown>> = []
  const agentHomeId = '00000000-0000-4000-8000-000000000099'
  const { app } = makeApp('allow', {
    getSpace: async () => makeSpace({
      createdBy: agentHomeId,
      ownerAgentId: agentHomeId,
      visibility: 'private',
      writeRestricted: true,
    }),
    updateSpace: async (_organizationId, _spaceId, input) => {
      calls.push(input)
      return makeSpace({
        createdBy: agentHomeId,
        ownerAgentId: agentHomeId,
        visibility: 'private',
        writeRestricted: input.writeRestricted ?? true,
      })
    },
  }, actorContext, [agentHomeId])

  const response = await app.inject({
    method: 'PATCH',
    url: `/api/knowledge-base/spaces/${spaceId}`,
    payload: { writeRestricted: false },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(calls, [{ writeRestricted: false }])
  await app.close()
})

// The session's `proj` claim is only the caller's oldest project membership, so
// scoping the space list to it hid org-visibility spaces filed in a sibling
// project and the caller's own "My Docs" when it lived under another project —
// and an empty list makes the admin seed a duplicate "General". What the caller
// may see is canReadSpace's decision inside listSpaces, not their session.
test('knowledge space listing is organization-wide unless a project is requested', async () => {
  const seen: Array<string | undefined> = []
  const { app } = makeApp('allow', {
    listSpaces: async (input) => {
      seen.push(input.projectId)
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })

  const orgWide = await app.inject({ method: 'GET', url: '/api/knowledge-base/spaces' })
  assert.equal(orgWide.statusCode, 200)

  const otherProjectId = '00000000-0000-4000-8000-0000000000a1'
  const narrowed = await app.inject({
    method: 'GET',
    url: `/api/knowledge-base/spaces?projectId=${otherProjectId}`,
  })
  assert.equal(narrowed.statusCode, 200)

  assert.deepEqual(seen, [undefined, otherProjectId])
  await app.close()
})

test('knowledge space listing forwards pagination direction and explicit personal-space access', async () => {
  const seen: Array<{ cursor?: string; direction?: string; includePersonal?: boolean }> = []
  const { app } = makeApp('allow', {
    listSpaces: async (input) => {
      seen.push({
        cursor: input.cursor,
        direction: input.direction,
        includePersonal: input.includePersonal,
      })
      return {
        data: [makeSpace()],
        meta: {
          cursor: 'next-from-provider',
          hasMore: true,
          previousCursor: 'previous-from-provider',
        },
      }
    },
  })

  const response = await app.inject({
    method: 'GET',
    url: '/api/knowledge-base/spaces?cursor=cursor-from-client&direction=backward&includePersonal=true',
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(seen, [{
    cursor: 'cursor-from-client',
    direction: 'backward',
    includePersonal: true,
  }])
  assert.deepEqual(response.json().meta, {
    hasMore: true,
    nextCursor: 'next-from-provider',
    prevCursor: 'previous-from-provider',
  })
  await app.close()
})

test('knowledge search is organization-wide unless a project is requested', async () => {
  const { app, documentSearches } = makeApp('allow')

  const orgWide = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook' },
  })
  assert.equal(orgWide.statusCode, 200)

  const otherProjectId = '00000000-0000-4000-8000-0000000000a2'
  const narrowed = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook', projectId: otherProjectId },
  })
  assert.equal(narrowed.statusCode, 200)

  assert.deepEqual(documentSearches.map((query) => query.values.includes(otherProjectId)), [false, true])
  await app.close()
})
