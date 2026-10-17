import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { ApiClientError, createApiClient } from '@nessie/client-core'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createFileService, getStorage } from '@nessie/runtime'
import { parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { importSavedReplies } from '../../admin/src/facades/comms-saved-replies/import.js'
import type { KnowledgePageRecord } from '../../admin/src/facades/knowledge/hooks.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Saved Reply imports use native HTTP completion and body-free inventory before selected detail preflight', async t => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID()
  const projects = [randomUUID(), randomUUID()], teams = [randomUUID(), randomUUID()]
  const spaces = [randomUUID(), randomUUID()]
  const app = Fastify()
  const requests: Array<{ method: string; path: string; ifMatch?: string }> = []
  t.after(async () => {
    await app.close()
    try {
      await prisma.$transaction(async tx => {
        await tx.project.updateMany({ where: { organizationId }, data: { teamId: null } })
        await tx.organization.deleteMany({ where: { id: organizationId } })
        await tx.user.deleteMany({ where: { id: userId } })
      })
    } finally { await prisma.$disconnect() }
  })
  await prisma.organization.create({ data: { id: organizationId, name: 'Native Saved Replies HTTP fixture' } })
  // An unbound local-install test principal, never a copied UOA human profile.
  await prisma.user.create({ data: { id: userId, email: `${userId}@fixture.invalid`, displayName: '' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
  for (let index = 0; index < teams.length; index++) {
    await prisma.project.create({ data: { id: projects[index], organizationId, name: `Project ${index}` } })
    await prisma.team.create({ data: { id: teams[index], projectId: projects[index]!, name: `Team ${index}` } })
    await prisma.project.update({ where: { id: projects[index] }, data: { teamId: teams[index] } })
    await prisma.projectMember.create({ data: { projectId: projects[index]!, userId, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: teams[index]!, userId, role: 'member' } })
    await prisma.knowledgeSpace.create({ data: { id: spaces[index], organizationId, projectId: projects[index]!,
      teamId: teams[index], name: `Team replies ${index}`, visibility: 'team', createdBy: userId } })
  }
  for (const resourceType of ['knowledge_page', 'knowledge_space'] as const) {
    for (const action of ['view', 'read', 'create', 'edit'] as const) {
      const rule = await prisma.policyRule.create({ data: { organizationId, scope: 'organization',
        scopeId: organizationId, resourceType, action, effect: 'allow', createdBy: userId } })
      await prisma.policyBinding.create({ data: { policyRuleId: rule.id, actorType: 'role', actorId: '*' } })
    }
  }
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, projectId: projects[0]!, teamId: parseTeamId(teams[0]!) },
    actionContext: { requestId: randomUUID() } }
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const provider = createNativeKnowledgeProvider(prisma)
  registerApiErrorHandler(app)
  app.addHook('onRequest', async request => {
    requests.push({ method: request.method, path: request.url,
      ...(typeof request.headers['if-match'] === 'string' ? { ifMatch: request.headers['if-match'] } : {}) })
  })
  registerKnowledgeBaseRoutes(app, { prisma, requireActorContext: () => actor, knowledgeProvider: provider,
    sharedModelClient: null, fileService: createFileService({ prisma, storage: getStorage(config.storage),
      maxUploadBytes: config.storage.maxUploadBytes }),
    realtimeHub: { publishDocumentEphemeral: async () => ({ inlined: false }) } })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const api = createApiClient({ baseUrl: origin, token: null })
  const inventoryPath = `/api/knowledge-base/spaces/${spaces[0]}/pages?includeArchived=true&limit=200`
  const inventory = () => api.getPage<KnowledgePageRecord[]>(inventoryPath)
  const writes = () => requests.filter(row => row.method === 'POST' || row.method === 'PATCH')
  const details = () => requests.filter(row => row.method === 'GET' && /^\/api\/knowledge-base\/pages\//.test(row.path))
  const source = { sourceId: 'first-source', title: 'First reply', body: '<p>Original reply.</p>', topic: 'Support' }
  const other = { ...source, sourceId: 'second-source', title: 'Second reply' }

  const empty = await inventory()
  assert.deepEqual(empty.data, [])
  assert.deepEqual(empty.meta, { hasMore: false, nextCursor: null, prevCursor: null })
  requests.length = 0
  assert.deepEqual(await importSavedReplies(api, spaces[0]!, [source, other]),
    { created: 2, updated: 0, unchanged: 0 })
  assert.equal(writes().length, 2)
  assert.equal(details().length, 2, 'first import verifies only its two writes')
  const initial = await inventory()
  assert.equal(initial.data.length, 2)
  assert.ok(initial.data.every(page => page.latestVersion?.body === null), 'actual native inventory stays body-free')
  const first = initial.data.find(page => page.title === source.title)!
  const unrelated = await provider.createPage({ organizationId, spaceId: spaces[0]!, projectId: projects[0]!,
    title: 'Unrelated large body', body: '<p>Not an import detail.</p>'.repeat(1_000),
    authorId: userId, authorType: 'user', createdBy: userId })

  requests.length = 0
  assert.deepEqual(await importSavedReplies(api, spaces[0]!, [source, other]),
    { created: 0, updated: 0, unchanged: 2 })
  assert.equal(writes().length, 0)
  assert.equal(details().length, 2)
  assert.ok(details().every(row => !row.path.endsWith(unrelated.id)))

  const corrected = { ...source, body: '<p>Updated source.</p>', sourceVersion: '2' }
  requests.length = 0
  assert.deepEqual(await importSavedReplies(api, spaces[0]!, [corrected, other]),
    { created: 0, updated: 1, unchanged: 1 })
  assert.deepEqual(writes().map(row => ({ method: row.method, path: row.path, ifMatch: row.ifMatch })),
    [{ method: 'PATCH', path: `/api/knowledge-base/pages/${first.id}`, ifMatch: String(first.revision) }])
  const firstWrite = requests.findIndex(row => row.method === 'PATCH')
  assert.equal(requests.slice(0, firstWrite).filter(row => /^\/api\/knowledge-base\/pages\//.test(row.path)).length, 2)
  const saved = await provider.getPage(organizationId, first.id)
  assert.equal(saved?.status, 'draft')
  assert.equal(saved?.publishedVersionId, null)
  assert.equal(saved?.latestVersion?.body, corrected.body)

  // Refusal is from the actual selected team's owning detail, after a real list.
  const earlier = { ...source, sourceId: 'new-before-existing', title: 'New reply before conflict' }
  const selectedTeam404 = (code: string) => (error: unknown) => {
    assert.ok(error instanceof ApiClientError)
    assert.equal(error.status, 404)
    assert.equal(error.code, code)
    return true
  }
  const moveBeforeRead = { ...api, get: async <T>(path: string) => {
    if (path.endsWith(first.id)) await prisma.knowledgePage.update({ where: { id: first.id },
      data: { spaceId: spaces[1], projectId: projects[1], teamId: teams[1] } })
    return api.get<T>(path)
  } }
  requests.length = 0
  try {
    await assert.rejects(importSavedReplies(moveBeforeRead, spaces[0]!, [earlier, corrected]),
      selectedTeam404('KNOWLEDGE_PAGE_NOT_FOUND'))
    assert.equal(writes().length, 0, 'new source earlier in the batch must not write before an entitled detail succeeds')
  } finally {
    await prisma.knowledgePage.update({ where: { id: first.id },
      data: { spaceId: spaces[0], projectId: projects[0], teamId: teams[0] } })
  }
  await provider.updatePage(first.id, { organizationId, authorId: userId, authorType: 'user',
    body: '<p>Local editorial correction.</p>' })
  requests.length = 0
  await assert.rejects(importSavedReplies(api, spaces[0]!, [earlier, corrected]), /Locally edited reply/)
  assert.equal(writes().length, 0)
  assert.equal((await provider.getPage(organizationId, first.id))?.latestVersion?.body,
    '<p>Local editorial correction.</p>')
  requests.length = 0
  await assert.rejects(importSavedReplies(api, spaces[1]!, [earlier]), selectedTeam404('KNOWLEDGE_SPACE_NOT_FOUND'))
  assert.equal(writes().length, 0)
  assert.equal(await prisma.knowledgePage.count({ where: { organizationId } }), 3)
  t.diagnostic(JSON.stringify({ proof: 'real-loopback-HTTP/native-provider/PostgreSQL/import-client',
    first: { inventory: 1, creates: 2, verificationDetails: 2 },
    unchanged: { inventory: 1, selectedDetails: 2, writes: 0 },
    update: { inventory: 1, selectedDetails: 2, patches: 1, verificationDetails: 1 },
    unrelatedDetailReads: 0, conflictWrites: 0,
    limitations: 'Local unbound actor supplied at route admission; not JWT/live UOA/full application proof.' }))
})
