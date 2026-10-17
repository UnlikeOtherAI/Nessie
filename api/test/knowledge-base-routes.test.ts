import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CreatePageInput, UpdatePageInput } from '@nessie/knowledge'
import { registerKnowledgeFinderRoutes } from '../src/routes/knowledge-finder.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { KnowledgeConflictError, KnowledgePageRevisionConflictError } from '@nessie/knowledge'
import {
  actorContext,
  makeApp,
  makePage,
  organizationId,
  pageId,
  projectId,
  spaceId,
  versionConflictError,
  versionId,
} from './knowledge-base-route-support.js'
test('only finite Documents root and summary routes opt into admission proof reuse', async t => {
  const app = Fastify()
  t.after(() => app.close())
  const opted = new Set<string>()
  app.addHook('onRoute', route => {
    const methods = Array.isArray(route.method) ? route.method : [route.method]
    if (methods.includes('GET') && route.config?.reuseUoaRead === true) opted.add(route.url)
  })
  const deps = { prisma: {}, knowledgeProvider: makeProvider([]), requireActorContext: () => actorContext } as never
  registerKnowledgeBaseRoutes(app, deps)
  registerKnowledgeFinderRoutes(app, deps)
  await app.ready()
  assert.deepEqual([...opted].sort(), [
    '/api/knowledge-base/root', '/api/knowledge-base/spaces/:spaceId/page-summaries',
  ])
})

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
  const { app } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
    searchPagesHybrid: async () => {
      searchCalls.push('searchPagesHybrid')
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
  await app.close()
})

test('knowledge search uses hybrid mode by default when a query is present', async () => {
  const searchCalls: string[] = []
  const { app } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
    searchPagesHybrid: async (input) => {
      searchCalls.push('searchPagesHybrid')
      assert.equal(input.query, 'runbook')
      assert.equal(input.queryEmbedding, null)
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
  })
  const response = await app.inject({
    method: 'POST',
    url: '/api/knowledge-base/search',
    payload: { query: 'runbook' },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(searchCalls, ['searchPagesHybrid'])
  await app.close()
})

test('knowledge search honors an explicit keyword mode even with a query present', async () => {
  const searchCalls: string[] = []
  const { app } = makeApp('allow', {
    searchPages: async () => {
      searchCalls.push('searchPages')
      return { data: [], meta: { cursor: null, hasMore: false } }
    },
    searchPagesHybrid: async () => {
      searchCalls.push('searchPagesHybrid')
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
