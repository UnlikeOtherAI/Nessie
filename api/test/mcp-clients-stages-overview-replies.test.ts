import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { type AgentAccessScope, PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { commsLifecycleReaderFor, commsStagesReaderFor, registerCommsOverviewRoutes } from '../src/routes/comms/overview.js'
import { registerSalesLifecycleRoutes } from '../src/routes/comms/sales-lifecycle.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { runKnowledgeInferenceRequestContext } from '../src/services/knowledge-inference-origin.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { actorFor, seedContacts, ORIGIN } from './comms-contacts-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const setup = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const app = Fastify()
  t.after(async () => { await app.close(); await seed.cleanup(); await prisma.$disconnect() })
  await prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: seed.organizationId, userId: seed.manager.id } },
    data: { role: 'owner' },
  })
  const team = await prisma.team.findUniqueOrThrow({ where: { id: seed.teamA } })
  const tenant = { organizationId: seed.organizationId, projectId: team.projectId, teamId: team.id }
  await prisma.projectMember.createMany({ data: [seed.manager.id, seed.responder.id].map(userId => ({
    projectId: team.projectId, userId,
  })) })
  await seedDefaultPolicies(prisma, seed.organizationId, seed.manager.id)
  const human = { ...actorFor(seed.organizationId, seed.manager.id), tenant }
  human.actor.roles = ['owner']
  const humanToken = randomUUID()
  const deps = {
    authSecret: 'isolated-clients-parity-secret',
    config: { mode: 'local', api: { mcpAliasOrigins: [] },
      integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' } },
    encryptionKeyRing: 'isolated-clients-parity-encryption-key',
    uoaAssuranceResolver: async () => { throw new Error('The local fixture has no UOA assurance') },
    personDisplays: createLivePersonDisplayResolver(),
    prisma,
    allowedCorsOrigins: new Set([ORIGIN]),
    parseHeaderValue: (value: string) => value,
    isJsonContentType: () => true,
    requireActorContext: (request: { actorContext: typeof human }) => request.actorContext,
    requireUserActor: () => true,
    authenticateRequest: async (request: { headers: { authorization?: string }; actorContext?: typeof human },
      reply: { code: (status: number) => { send: () => void } }) => {
      if (request.headers.authorization === `Bearer ${humanToken}`) {
        request.actorContext = human
        return true
      }
      reply.code(401).send()
      return false
    },
  } as unknown as RouteDeps
  app.addHook('onRequest', (_request, _reply, done) => runKnowledgeInferenceRequestContext(done))
  registerGlobalAuthHook(app, deps)
  const lifecycle = commsLifecycleReaderFor(deps)
  const stages = commsStagesReaderFor(deps)
  registerSalesLifecycleRoutes(app, deps)
  registerCommsOverviewRoutes(app, deps, lifecycle, stages)
  registerCustomerCommsConversationRoutes(app, deps, null, { stages })
  registerKnowledgeBaseRoutes(app, deps)
  registerMcpEndpointRoutes(app, deps, undefined,
    createMcpClientsRuntime(deps, { meta: null, sms: null, lifecycle, stages }))
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const person = async (path: string, payload?: Record<string, unknown>) => {
    const response = await fetch(`${origin}${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${humanToken}`, 'content-type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
    })
    const body = await response.json()
    assert.equal(response.ok, true, JSON.stringify(body))
    return body.data
  }
  const paired = async (scopes: AgentAccessScope[], userId = seed.manager.id) => {
    const { token } = await mintAgentAccessCredential(prisma, { ...tenant, userId, scopes, label: 'Clients parity' })
    return async (name: string, args: Record<string, unknown> = {}) => {
      const response = await fetch(`${origin}/mcp`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`, 'content-type': 'application/json',
          accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        signal: AbortSignal.timeout(15_000),
      })
      const body = await response.text()
      assert.equal(response.status, 200, body)
      const event = body.split('\n').find(line => line.startsWith('data: '))
      assert.ok(event, body)
      const result = JSON.parse(event.slice(6)).result
      assert.ok(result?.content[0]?.text, body)
      return JSON.parse(result.content[0].text)
    }
  }
  return { prisma, seed, tenant, paired, person }
}

databaseTest('paired sales stage writes keep both fences and each route’s authority', async t => {
  const { prisma, seed, paired, person } = await setup(t)
  const call = await paired(['clients_read', 'clients_write'])
  const member = await paired(['clients_read', 'clients_write'], seed.responder.id)
  const denied = await paired(['documents_read'])
  const cataloguePath = '/api/v1/comms/outbox/lifecycle'
  const rules = await call('nessie_clients_sales_stages_get')
  assert.deepEqual(rules, await person(cataloguePath))
  assert.equal((await denied('nessie_clients_sales_stages_get')).scope, 'clients_read')

  const stage = { key: 'qualified', label: 'Qualified', mark: 'prospect', color: '#345678', instruction: 'Confirm fit.' }
  const add = { version: rules.version, stages: [...rules.stages, stage] }
  assert.equal((await member('nessie_clients_sales_stages_update', add)).code, 'OUTBOX_NOT_AUTHORIZED')
  const added = await call('nessie_clients_sales_stages_update', add)
  assert.equal(added.version, rules.version + 1)
  assert.equal((await call('nessie_clients_sales_stages_update', add)).code, 'OUTBOX_REVISION_CONFLICT')
  const reordered = await call('nessie_clients_sales_stages_update',
    { version: added.version, stages: [stage, ...rules.stages] })
  assert.equal(reordered.stages[0].key, stage.key)

  const contact = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'customer@example.test' })
  const stream = await prisma.commsStream.findFirstOrThrow({ where: { identityId: contact.id } })
  const ids = { conversationId: contact.conversationId, streamId: stream.id }
  const stagePath = `/api/v1/comms/conversations/${ids.conversationId}/lifecycle?streamId=${ids.streamId}`
  const before = await call('nessie_clients_conversation_sales_stage_get', ids)
  assert.deepEqual(before, await person(stagePath))
  assert.equal((await member('nessie_clients_conversation_sales_stage_get', ids)).code, 'OUTBOX_NOT_AUTHORIZED')
  const correction = { ...ids, expectedGeneration: before.generation, stage: stage.key }
  assert.equal((await member('nessie_clients_conversation_sales_stage_update', correction)).code, 'OUTBOX_NOT_AUTHORIZED')
  const changed = await call('nessie_clients_conversation_sales_stage_update', correction)
  assert.equal(changed.stage, stage.key)
  assert.equal((await call('nessie_clients_conversation_sales_stage_update', correction)).code, 'OUTBOX_REVISION_CONFLICT')

  const archive = { version: reordered.version, stages: rules.stages }
  assert.equal((await call('nessie_clients_sales_stages_update', archive)).code, 'OUTBOX_NOT_ANSWERABLE')
  const retired = await call('nessie_clients_sales_stages_update', { ...archive, replacements: { qualified: 'prospect' } })
  assert.deepEqual(retired.retired, { qualified: 'prospect' })
  assert.deepEqual(retired, await person(cataloguePath))
  assert.equal((await person(stagePath)).stage, 'prospect')
})

databaseTest('each paired dashboard section matches its human route', async t => {
  const { paired, person, seed } = await setup(t)
  const visible = await seed.hear(seed.endpoints.mail, { provider: 'email', from: 'visible@example.test' })
  const hidden = await seed.hear(seed.endpoints.sales, { provider: 'email', from: 'hidden@example.test' })
  const call = await paired(['clients_read'])
  for (const [section, path, args] of [
    ['queue', '/overview/queue?tab=open&page=1', { tab: 'open', page: 1 }],
    ['team', '/overview/team', {}],
    ['trend', '/overview/trend?days=7&tz=UTC', { days: 7, tz: 'UTC' }],
    ['lifecycle', '/overview/lifecycle', {}],
    ['stages', '/overview/stages', {}],
    ['counts', '/conversations/counts', {}],
    ['stage_counts', '/conversations/stage-counts', {}],
    ['account_attention', '/conversations/account-attention', {}],
  ] as const) {
    const result = await call('nessie_clients_overview_get', { section, ...args })
    assert.deepEqual(result, await person(`/api/v1/comms${path}`), section)
    if (section === 'queue') {
      const ids = result.rows.map((row: { id: string }) => row.id)
      assert.ok(ids.includes(visible.conversationId))
      assert.ok(!ids.includes(hidden.conversationId))
    }
  }
  assert.equal((await call('nessie_clients_overview_get', { section: 'trend', days: 7, tz: 'No/Such' })).code,
    'VALIDATION_ERROR')
  const denied = await paired(['clients_write'])
  assert.equal((await denied('nessie_clients_overview_get', { section: 'queue' })).scope, 'clients_read')
})

databaseTest('paired replies use team spaces, a revision fence and a human publication', async t => {
  const { prisma, tenant, seed, paired, person } = await setup(t)
  const call = await paired(['clients_read', 'clients_write'])
  const documents = await paired(['documents_write'])
  const readOnly = await paired(['clients_read'])
  const spaceInput = { projectId: tenant.projectId, name: 'Local replies' }
  assert.equal((await readOnly('nessie_space_create', spaceInput)).scope, 'documents_write')
  assert.equal((await documents('nessie_space_create', { ...spaceInput, projectId: randomUUID() })).code, 'POLICY_DENIED')
  const createdSpace = await documents('nessie_space_create', spaceInput)
  assert.ok(createdSpace.space, JSON.stringify(createdSpace))
  const { space } = createdSpace
  assert.equal(space.teamId, tenant.teamId)
  assert.equal((await person(`/api/v1/knowledge/spaces/${space.id}`)).visibility, 'team')

  const spaceId = space.id
  const discover = 'nessie_clients_saved_reply_spaces_list'
  assert.equal((await documents(discover)).scope, 'clients_read')
  assert.deepEqual((await call(discover)).spaces.find((item: { id: string }) => item.id === spaceId),
    { id: spaceId, name: space.name, canWrite: true })
  assert.deepEqual((await readOnly(discover)).spaces.find((item: { id: string }) => item.id === spaceId),
    { id: spaceId, name: space.name, canWrite: false })
  const draft = { spaceId, title: 'Shipping update', body: 'We will send the confirmed date.', creationKey: randomUUID() }
  assert.equal((await readOnly('nessie_clients_saved_reply_create', draft)).scope, 'clients_write')
  assert.equal((await call('nessie_clients_saved_reply_create', { ...draft, spaceId: randomUUID() })).code,
    'KNOWLEDGE_SPACE_NOT_FOUND')
  const created = await call('nessie_clients_saved_reply_create', draft)
  assert.ok(created.page, JSON.stringify(created))
  assert.equal(created.page.status, 'draft')
  assert.equal(created.publication.status, 'awaiting_approval')
  assert.equal(created.page.publishedVersion, null)
  const replay = await call('nessie_clients_saved_reply_create', draft)
  assert.equal(replay.page.id, created.page.id)
  assert.equal(replay.publication.approvalId, created.publication.approvalId)
  assert.equal((await call('nessie_clients_saved_reply_create', { ...draft, body: 'Different' })).code,
    'KNOWLEDGE_CREATION_CONFLICT')

  const search = { spaceId, labels: ['comms-saved-reply'], mode: 'keyword', limit: 50 }
  const read = await call('nessie_clients_saved_reply_list', { spaceId })
  assert.deepEqual(read.hits.map((h: { page: { id: string } }) => h.page.id), [created.page.id])
  assert.equal((await documents('nessie_clients_saved_reply_list', { spaceId })).scope, 'clients_read')
  const otherSpace = await prisma.knowledgeSpace.create({ data: {
    ...tenant, teamId: seed.teamB, createdBy: seed.outsider.id, name: 'Other replies', visibility: 'team',
  } })
  assert.equal((await call('nessie_clients_saved_reply_list', { spaceId: otherSpace.id })).code, 'KNOWLEDGE_SPACE_NOT_FOUND')
  assert.ok(!(await call(discover)).spaces.some((item: { id: string }) => item.id === otherSpace.id))

  const pageApi = `/api/v1/knowledge/pages/${created.page.id}`
  const published = await person(`${pageApi}/publish`, { expectedVersionId: created.page.latestVersion.id })
  assert.equal(published.publishedVersion.id, created.page.latestVersion.id)
  assert.equal((await call('nessie_clients_saved_reply_create', draft)).publication.status, 'published')
  const hits = await person('/api/v1/knowledge/search', search)
  assert.ok(hits.find((hit: { page: { id: string; publishedVersion: unknown } }) =>
    hit.page.id === created.page.id && hit.page.publishedVersion))

  const update = { pageId: created.page.id, expectedRevision: published.revision, body: 'The new draft.' }
  const ordinaryPage = await person(`/api/v1/knowledge/spaces/${spaceId}/pages`, { title: 'Ordinary document' })
  assert.equal((await call('nessie_clients_saved_reply_update',
    { ...update, pageId: ordinaryPage.id, expectedRevision: ordinaryPage.revision })).code, 'SAVED_REPLY_NOT_FOUND')
  assert.equal((await readOnly('nessie_clients_saved_reply_update', update)).scope, 'clients_write')
  const updated = await call('nessie_clients_saved_reply_update', update)
  assert.notEqual(updated.page.latestVersion.id, published.publishedVersion.id)
  assert.equal(updated.page.publishedVersion.id, published.publishedVersion.id)
  assert.equal((await call('nessie_clients_saved_reply_update', update)).code, 'KNOWLEDGE_PAGE_REVISION_CONFLICT')
  assert.equal((await person(pageApi)).latestVersion.id, updated.page.latestVersion.id)
  assert.equal((await call('nessie_clients_saved_reply_create', draft)).publication.code, 'SAVED_REPLY_PUBLICATION_REFUSED')

  // A receipt for the creation cannot request review of later metadata with the same version ID.
  const secondDraft = { ...draft, creationKey: randomUUID(), title: 'Returns' }
  const second = await call('nessie_clients_saved_reply_create', secondDraft)
  await prisma.knowledgePage.update({ where: { id: second.page.id },
    data: { metadata: { edition: 2 }, revision: { increment: 1 } } })
  const changed = await call('nessie_clients_saved_reply_create', secondDraft)
  assert.equal(changed.page.latestVersion.id, second.page.latestVersion.id)
  assert.equal(changed.publication.code, 'SAVED_REPLY_PUBLICATION_REFUSED')
})
