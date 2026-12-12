import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import Fastify from 'fastify'
import { z } from 'zod'

import { ServerConfigurationError, type ServerContext } from '../src/lib/server-context.js'
import { ApiDomainError, registerApiErrorHandler } from '../src/platform/errors.js'
import { parseRequest, sendAck, UuidSchema } from '../src/platform/http.js'
import { resolveGlobalRateLimitBucket } from '../src/platform/rate-limit.js'
import {
  API_SECTION_NAMES,
  parseEnabledApiSections,
  registerApiSection,
} from '../src/platform/section.js'
import { buildSectionApp } from '../src/platform/server-shell.js'
import { agentsSection, type AgentsSectionDeps } from '../src/sections/agents/index.js'
import { commsSection, type CommsSectionDeps } from '../src/sections/comms/index.js'
import { executorsSection, type ExecutorsSectionDeps } from '../src/sections/executors/index.js'
import { inferenceSection, type InferenceSectionDeps } from '../src/sections/inference/index.js'
import {
  integrationsSection,
  type IntegrationsSectionDeps,
} from '../src/sections/integrations/index.js'
import { knowledgeSection, type KnowledgeSectionDeps } from '../src/sections/knowledge/index.js'
import { messagingSection, type MessagingSectionDeps } from '../src/sections/messaging/index.js'
import { tasksSection, type TasksSectionDeps } from '../src/sections/tasks/index.js'
import { workflowsSection, type WorkflowsSectionDeps } from '../src/sections/workflows/index.js'

const actorContext = {
  actionContext: { requestId: 'req-modular-test' },
  actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user' as const, roles: ['owner'] },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000002' },
}

const makeFakeServerContext = (prisma: unknown): ServerContext => {
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  return {
    allowedCorsOrigins: new Set<string>(),
    authenticateRequest: async (request) => {
      request.actorContext = actorContext as never
      return true
    },
    config,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-secret' } },
    isAgentAccessibleToActor: async () => true,
    prisma: prisma as never,
    rateLimiter: {
      guard: async () => ({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
    } as never,
    requireActorContext: () => actorContext as never,
    requireOrgAdmin: () => true,
    requireOwner: () => true,
    requireUserActor: () => true,
    teamHostBaseDomain: undefined,
  } as unknown as ServerContext
}

test('parseEnabledApiSections parses canonical section lists and rejects typos loudly', () => {
  assert.equal(parseEnabledApiSections(undefined), null)
  assert.equal(parseEnabledApiSections('   '), null)

  const single = parseEnabledApiSections('inference')
  assert.ok(single)
  assert.deepEqual([...single], ['inference'])

  const multi = parseEnabledApiSections('inference, billing-platform ')
  assert.ok(multi)
  assert.deepEqual([...multi], ['inference', 'billing-platform'])

  assert.equal(API_SECTION_NAMES.length, 11)
  assert.throws(
    () => parseEnabledApiSections('inference,nonexistent'),
    (error: unknown) => error instanceof ServerConfigurationError
      && /nonexistent/.test(error.message),
  )
})

test('ApiDomainError and parseRequest produce canonical ApiError envelopes without raw casts', async (t) => {
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  registerApiErrorHandler(app)

  app.post('/items/:itemId', async (request, reply) => {
    const parsed = parseRequest(
      {
        body: z.object({ action: z.enum(['ok', 'boom']) }),
        params: z.object({ itemId: UuidSchema }),
        query: z.object({ dryRun: z.enum(['true', 'false']).optional() }),
      },
      request,
      reply,
    )
    if (!parsed) return reply
    if (parsed.body.action === 'boom') {
      throw new ApiDomainError({
        code: 'ITEM_CONFLICT',
        details: { itemId: parsed.params.itemId },
        message: 'Item cannot be modified right now',
        statusCode: 409,
      })
    }
    return sendAck(reply)
  })

  const badParam = await app.inject({
    method: 'POST',
    payload: { action: 'ok' },
    url: '/items/not-a-uuid',
  })
  assert.equal(badParam.statusCode, 400)
  assert.equal(badParam.json().error.code, 'VALIDATION_ERROR')
  assert.equal(badParam.json().error.field, 'params')

  const domainError = await app.inject({
    method: 'POST',
    payload: { action: 'boom' },
    url: '/items/00000000-0000-4000-8000-000000000010',
  })
  assert.equal(domainError.statusCode, 409)
  assert.deepEqual(domainError.json(), {
    error: {
      code: 'ITEM_CONFLICT',
      details: { itemId: '00000000-0000-4000-8000-000000000010' },
      message: 'Item cannot be modified right now',
    },
  })

  const ok = await app.inject({
    method: 'POST',
    payload: { action: 'ok' },
    url: '/items/00000000-0000-4000-8000-000000000010?dryRun=true',
  })
  assert.equal(ok.statusCode, 200)
  assert.deepEqual(ok.json(), { data: { ok: true } })
})

test('inferenceSection boots standalone via buildSectionApp with canonical /api/v1/inference paths and envelopes', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    agentLocalInferenceBinding: { findMany: async () => [] },
    inferenceProvider: { findMany: async () => [] },
    localInferenceHost: { findMany: async () => [] },
    localInferenceResource: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: InferenceSectionDeps = {
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    ledgerIdentity: null,
    modelApiKey: '',
    prisma: prisma as never,
    rateLimiter: serverContext.rateLimiter,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    subscriptionSecrets: null,
  }

  const { app } = await buildSectionApp(inferenceSection, { deps, serverContext })
  t.after(() => app.close())

  // Standalone server shell exposes its own health & readiness probes.
  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-inference', status: 'ok' } })

  const ready = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })
  assert.equal(ready.statusCode, 200)
  assert.equal(ready.json().data.ready, true)
  assert.equal(ready.json().data.service, 'api-inference')

  // Canonical list response on /api/v1/inference/local/hosts: data is array, meta is top-level.
  const hosts = await app.inject({ method: 'GET', url: '/api/v1/inference/local/hosts' })
  assert.equal(hosts.statusCode, 200)
  assert.deepEqual(hosts.json(), {
    data: [],
    meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 },
  })

  // Consolidated subscriptions path under /api/v1/inference/subscriptions/providers.
  const providers = await app.inject({
    method: 'GET',
    url: '/api/v1/inference/subscriptions/providers',
  })
  assert.equal(providers.statusCode, 200)
  assert.equal(providers.json().data.available, false)
  assert.ok(Array.isArray(providers.json().data.providers))

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  const legacyProviders = await app.inject({ method: 'GET', url: '/api/inference/providers' })
  assert.equal(legacyProviders.statusCode, 404)
  assert.equal(legacyProviders.json().error.code, 'NOT_FOUND')

  const legacyLocal = await app.inject({ method: 'GET', url: '/api/local-inference/hosts' })
  assert.equal(legacyLocal.statusCode, 404)

  const legacySub = await app.inject({ method: 'GET', url: '/api/model-subscriptions' })
  assert.equal(legacySub.statusCode, 404)
})

test('registerApiSection isolates a section under its canonical prefix', async (t) => {
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  registerApiErrorHandler(app)

  await registerApiSection(app, inferenceSection, {
    config: loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } }),
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-secret' } },
    isAgentAccessibleToActor: async () => true,
    ledgerIdentity: null,
    modelApiKey: '',
    prisma: { inferenceProvider: { findMany: async () => [] } } as never,
    rateLimiter: { guard: async () => ({ allowed: true, remaining: 100, retryAfterSeconds: 0 }) } as never,
    requireActorContext: () => actorContext as never,
    requireOrgAdmin: () => true,
    requireOwner: () => true,
    requireUserActor: () => true,
    subscriptionSecrets: null,
  })

  const res = await app.inject({ method: 'GET', url: '/api/v1/inference/providers' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { data: [] })
})

test('tasksSection boots standalone via buildSectionApp with canonical /api/v1/tasks paths and no legacy aliases', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    boardSourceConnection: { findMany: async () => [] },
    project: { findMany: async () => [] },
    task: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: TasksSectionDeps = {
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member', 'viewer'],
    authSecret: 'test-secret',
    config: serverContext.config,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    isProjectAccessibleToActor: async () => true,
    ledgerIdentity: null,
    listAccessibleProjectIds: async () => 'all',
    prisma: prisma as never,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: serverContext.requireActorContext,
    requireProjectModifier: async () => true,
    requireUserActor: serverContext.requireUserActor,
    resolveMembershipRole: () => 'member',
    sharedModelClient: null,
  }

  const { app } = await buildSectionApp(tasksSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-tasks', status: 'ok' } })

  const tasksRes = await app.inject({ method: 'GET', url: '/api/v1/tasks' })
  assert.equal(tasksRes.statusCode, 200)
  assert.deepEqual(tasksRes.json(), { data: [] })

  const projectsRes = await app.inject({ method: 'GET', url: '/api/v1/tasks/projects' })
  assert.equal(projectsRes.statusCode, 200)
  assert.deepEqual(projectsRes.json(), { data: [] })

  const connectionsRes = await app.inject({ method: 'GET', url: '/api/v1/tasks/board-sources/connections' })
  assert.equal(connectionsRes.statusCode, 200)
  assert.deepEqual(connectionsRes.json(), { data: [] })

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  for (const legacyUrl of [
    '/api/tasks',
    '/api/task-sets',
    '/api/projects',
    '/api/board-sources/connections',
  ]) {
    const legacyRes = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(legacyRes.statusCode, 404, `Expected 404 for legacy ${legacyUrl}`)
    assert.equal(legacyRes.json().error.code, 'NOT_FOUND')
  }
})

test('knowledgeSection boots standalone via buildSectionApp with canonical /api/v1/knowledge paths', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    policyRule: { findMany: async () => [] },
    organizationMember: { findFirst: async () => ({ role: 'owner' }) },
    projectMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: KnowledgeSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    config: serverContext.config,
    fileService: {
      currentUsage: async () => ({ usedBytes: 0n, limitBytes: null }),
      usageForScope: async () => 0n,
    } as never,
    isProjectAccessibleToActor: async () => true,
    knowledgeProvider: {
      listSpaces: async () => ({
        data: [],
        meta: { cursor: null, hasMore: false, previousCursor: null, total: 0 },
      }),
    } as never,
    listAccessibleProjectIds: async () => [],
    prisma: prisma as never,
    realtimeHub: {
      addDocumentConnection: () => ({}),
      publishDocumentEphemeral: async () => undefined,
      removeDocumentConnection: () => undefined,
    } as never,
    requireActorContext: serverContext.requireActorContext,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
  }

  const { app } = await buildSectionApp(knowledgeSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-knowledge', status: 'ok' } })

  const spaces = await app.inject({ method: 'GET', url: '/api/v1/knowledge/spaces' })
  assert.equal(spaces.statusCode, 200)
  assert.deepEqual(spaces.json(), {
    data: [],
    meta: { hasMore: false, nextCursor: null, prevCursor: null, total: 0 },
  })

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  const legacySpaces = await app.inject({ method: 'GET', url: '/api/knowledge-base/spaces' })
  assert.equal(legacySpaces.statusCode, 404)
  assert.equal(legacySpaces.json().error.code, 'NOT_FOUND')

  const legacyUpload = await app.inject({ method: 'POST', url: '/api/uploads' })
  assert.equal(legacyUpload.statusCode, 404)

  const legacyAttachment = await app.inject({
    method: 'GET',
    url: '/api/attachments/00000000-0000-4000-8000-000000000099',
  })
  assert.equal(legacyAttachment.statusCode, 404)
})

test('commsSection boots standalone via buildSectionApp with canonical /api/v1/comms paths and envelopes', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    queueJob: { create: async () => ({ id: 'job-1' }) },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: CommsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: 'test-auth-secret',
    config: serverContext.config,
    deepCrmMcpIdentity: null,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isJsonContentType: () => true,
    mcpSecretStore: { put: async () => 'secret_mcp_test' } as never,
    parseHeaderValue: (value) => (typeof value === 'string' ? value : undefined),
    prisma: prisma as never,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
  }

  const { app } = await buildSectionApp(commsSection, { deps, serverContext })
  t.after(() => app.close())

  // Standalone server shell exposes its own health probe.
  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-comms', status: 'ok' } })

  // Canonical comms providers path.
  const providers = await app.inject({ method: 'GET', url: '/api/v1/comms/providers' })
  assert.equal(providers.statusCode, 200)
  assert.ok(Array.isArray(providers.json().data.providers))

  // Canonical webhook ack uses `{ data: { ok: true } }` while Slack url_verification echoes `{ challenge }`.
  const slackChallenge = await app.inject({
    method: 'POST',
    payload: { challenge: 'slack-echo-token', type: 'url_verification' },
    url: '/api/v1/comms/webhooks/slack',
  })
  assert.equal(slackChallenge.statusCode, 200)
  assert.deepEqual(slackChallenge.json(), { challenge: 'slack-echo-token' })

  const googleWebhook = await app.inject({
    method: 'POST',
    payload: { message: {} },
    url: '/api/v1/comms/webhooks/google',
  })
  assert.equal(googleWebhook.statusCode, 200)
  assert.deepEqual(googleWebhook.json(), { data: { ok: true } })

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  for (const legacyUrl of [
    '/api/comms/providers',
    '/api/mail/accounts',
    '/api/mailbox',
    '/api/mailbox-connections',
    '/api/gmail/send-grants',
    '/api/agent-email/config',
  ]) {
    const legacy = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(legacy.statusCode, 404, `legacy ${legacyUrl} must 404`)
    assert.equal(legacy.json().error.code, 'NOT_FOUND')
  }
})

test('workflowsSection boots standalone via buildSectionApp with canonical /api/v1/workflows paths and rejects legacy paths', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    agentTrigger: { findMany: async () => [] },
    approvalRequest: { count: async () => 0, findMany: async () => [] },
    policyRule: { findMany: async () => [] },
    resourceLock: { findMany: async () => [] },
    secret: { findMany: async () => [] },
    workflowInstallation: { findMany: async () => [] },
    workflowRun: { findMany: async () => [] },
    workflowTemplate: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: WorkflowsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    buildChannelRealtimeScopes: () => [],
    config: serverContext.config,
    isJsonContentType: () => true,
    isTriggerAccessibleToActor: async () => true,
    isTriggerTargetWritableByActor: async () => true,
    isWorkflowInstallationAccessibleToActor: async () => true,
    parseHeaderValue: () => undefined,
    prisma: prisma as never,
    readFirstHeader: () => undefined,
    readWebhookApiKey: () => undefined,
    realtimeHub: {
      addSseConnection: async () => ({}) as never,
      publishWs: async () => undefined,
      removeSseConnection: () => undefined,
    } as never,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
    teamHostBaseDomain: undefined,
  }

  const { app } = await buildSectionApp(workflowsSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-workflows', status: 'ok' } })

  // Canonical static sub-routes do not collide with /:workflowTemplateId.
  const templates = await app.inject({ method: 'GET', url: '/api/v1/workflows' })
  assert.equal(templates.statusCode, 200)
  assert.deepEqual(templates.json().data, [])

  const installations = await app.inject({ method: 'GET', url: '/api/v1/workflows/installations' })
  assert.equal(installations.statusCode, 200)
  assert.deepEqual(installations.json().data, [])

  const runs = await app.inject({ method: 'GET', url: '/api/v1/workflows/runs' })
  assert.equal(runs.statusCode, 200)
  assert.deepEqual(runs.json().data, [])

  const pendingCount = await app.inject({
    method: 'GET',
    url: '/api/v1/workflows/approvals/pending/count',
  })
  assert.equal(pendingCount.statusCode, 200)
  assert.deepEqual(pendingCount.json(), { data: { count: 0 } })

  const locks = await app.inject({ method: 'GET', url: '/api/v1/workflows/resource-locks' })
  assert.equal(locks.statusCode, 200)
  assert.deepEqual(locks.json(), { data: [] })

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  for (const legacyUrl of [
    '/api/workflows',
    '/api/workflow-installations',
    '/api/workflow-runs',
    '/api/triggers',
    '/api/approvals',
    '/api/audit-log',
    '/api/secrets',
    '/api/resource-locks',
    '/api/settings/scoped',
  ]) {
    const res = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(res.statusCode, 404, `legacy ${legacyUrl} should be 404`)
    assert.equal(res.json().error.code, 'NOT_FOUND')
  }
})

test('messagingSection boots standalone via buildSectionApp with canonical /api/v1/messaging paths', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    channel: { findMany: async () => [] },
    userFavorite: { findMany: async () => [] },
    webPushSubscription: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: MessagingSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: 'test-secret',
    buildChannelRealtimeScopes: () => [],
    config: serverContext.config,
    createAgentVisibilityScope: () => ({}) as never,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService: {} as never,
    filterAuthorizedScopes: async () => [],
    getChannelIfMember: async () => null,
    getVisibleChannel: async () => null,
    ledgerIdentity: null,
    loadPersonalAssistantState: async () => null,
    messageMemoryCaptureConfig: null,
    prisma: prisma as never,
    rateLimiter: serverContext.rateLimiter,
    realtimeHub: {
      addSseConnection: async () => ({}) as never,
      publishSse: async () => undefined,
      publishWs: async () => undefined,
      registerWsConnection: () => ({}) as never,
      removeSseConnection: () => undefined,
      removeWsConnection: () => undefined,
      setWsScopes: () => undefined,
    } as never,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
  }

  const { app } = await buildSectionApp(messagingSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-messaging', status: 'ok' } })

  const favorites = await app.inject({ method: 'GET', url: '/api/v1/messaging/favorites' })
  assert.equal(favorites.statusCode, 200)
  assert.deepEqual(favorites.json(), { data: [] })

  const capability = await app.inject({ method: 'GET', url: '/api/v1/messaging/voice/capability' })
  assert.equal(capability.statusCode, 200)
  assert.equal(typeof capability.json().data.available, 'boolean')

  const pushConfig = await app.inject({ method: 'GET', url: '/api/v1/messaging/push/web/config' })
  assert.equal(pushConfig.statusCode, 200)
  assert.equal(pushConfig.json().data.enabled, false)

  // Greenfield: legacy unversioned messaging paths are gone (no compat aliases).
  for (const legacy of [
    '/api/channels',
    '/api/dm/00000000-0000-4000-8000-000000000001',
    '/api/direct-messages/unread',
    '/api/alerts',
    '/api/favorites',
    '/api/voice/capability',
    '/api/push/web/config',
  ]) {
    const res = await app.inject({ method: 'GET', url: legacy })
    assert.equal(res.statusCode, 404, `Expected 404 for legacy path ${legacy}`)
  }
})

test('agentsSection boots standalone via buildSectionApp with canonical /api/v1/agents paths and no legacy aliases', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    agent: { findMany: async () => [] },
    plan: { findMany: async () => [] },
    run: { findMany: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: AgentsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: 'test-agents-secret',
    buildChannelRealtimeScopes: () => [],
    config: serverContext.config,
    createAgentVisibilityScope: () => ({
      includeAllOrgChannels: true,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }) as never,
    dashboardCredentials: {
      delete: async () => undefined,
      put: async () => 'secret_dashboard_test',
      resolve: async () => null,
    },
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService: {} as never,
    getChannelIfMember: async () => null,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    ledgerIdentity: null,
    loadPersonalAssistantState: async () => null,
    mcpSecretStore: {} as never,
    messageMemoryCaptureConfig: null,
    prisma: prisma as never,
    realtimeHub: { publishWs: async () => undefined } as never,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    thoughtService: null,
  }

  const { app } = await buildSectionApp(agentsSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-agents', status: 'ok' } })

  const agents = await app.inject({ method: 'GET', url: '/api/v1/agents' })
  assert.equal(agents.statusCode, 200)
  assert.deepEqual(agents.json(), { data: [] })

  const pa = await app.inject({ method: 'GET', url: '/api/v1/agents/personal-assistant' })
  assert.equal(pa.statusCode, 200)
  assert.deepEqual(pa.json(), { data: null })

  const activeRuns = await app.inject({ method: 'GET', url: '/api/v1/agents/runs/active' })
  assert.equal(activeRuns.statusCode, 200)
  assert.deepEqual(activeRuns.json(), { data: { restartable: [], runs: [] } })

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  for (const legacyUrl of [
    '/api/agents',
    '/api/personal-assistant',
    '/api/runs/active',
    '/api/plans',
    '/api/outcome-jobs',
  ]) {
    const res = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(res.statusCode, 404, `expected 404 for ${legacyUrl}`)
    assert.equal(res.json().error.code, 'NOT_FOUND')
  }

  assert.equal(
    resolveGlobalRateLimitBucket({
      isPublic: false,
      method: 'POST',
      routePath: '/api/v1/agents',
    }),
    'agentWriteIp',
  )
})

test('executorsSection boots standalone via buildSectionApp with canonical /api/v1/executors paths', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    cloudBrowserConnection: { findMany: async () => [] },
    executionEnvironmentTemplate: { findMany: async () => [] },
    executor: { findMany: async () => [], updateMany: async () => ({ count: 0 }) },
    executorPairingCode: { updateMany: async () => ({ count: 0 }) },
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: ExecutorsSectionDeps = {
    authSecret: 'test-auth-secret',
    authenticateRequest: serverContext.authenticateRequest,
    buildChannelRealtimeScopes: (() => []) as never,
    config: serverContext.config,
    dashboardCredentials: { delete: async () => undefined, put: async () => 'ref', resolve: async () => null },
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService: {} as never,
    isAgentAccessibleToActor: serverContext.isAgentAccessibleToActor,
    mcpSecretStore: {} as never,
    messageMemoryCaptureConfig: null,
    prisma: prisma as never,
    rateLimiter: serverContext.rateLimiter,
    realtimeHub: { publishWs: async () => undefined } as never,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
  }

  const { app } = await buildSectionApp(executorsSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-executors', status: 'ok' } })

  const templates = await app.inject({ method: 'GET', url: '/api/v1/executors/environments/templates' })
  assert.equal(templates.statusCode, 200)
  assert.deepEqual(templates.json(), { data: [] })

  const legacyTemplates = await app.inject({ method: 'GET', url: '/api/execution-environment-templates' })
  assert.equal(legacyTemplates.statusCode, 404)
  assert.equal(legacyTemplates.json().error.code, 'NOT_FOUND')

  const legacyExecutors = await app.inject({ method: 'GET', url: '/api/executors' })
  assert.equal(legacyExecutors.statusCode, 404)
})

test('integrationsSection boots standalone with canonical /api/v1/integrations routes and protocol root routes', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
  }
  const serverContext = makeFakeServerContext(prisma)
  const deps: IntegrationsSectionDeps = {
    buildChannelRealtimeScopes: () => [],
    config: {
      ...serverContext.config,
      api: {
        ...serverContext.config.api,
        publicUrl: 'https://api.example.test',
      },
    },
    deepCrmMcpIdentity: null,
    deepSignalMcpIdentity: null,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService: {} as never,
    getChannelIfMember: async () => null,
    isJsonContentType: () => true,
    isPersonalAssistantChannelType: () => false,
    isProjectAccessibleToActor: async () => true,
    ledgerIdentity: null,
    listAccessibleProjectIds: async () => 'all',
    loadPersonalAssistantState: async () => null,
    mcpSecretStore: { put: async () => 'secret_mcp_stub' },
    oauthSecretStore: { put: async () => 'secret_oauth_stub' },
    prisma: prisma as never,
    rateLimiter: serverContext.rateLimiter,
    readFirstHeader: () => undefined,
    realtimeHub: { publishWs: async () => ({}) } as never,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    secretResolver: { resolve: async () => null },
  }

  const { app } = await buildSectionApp(integrationsSection, { deps, serverContext })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-integrations', status: 'ok' } })

  // Protocol-mandated root routes mounted via registerRootRoutes
  const wellKnownMcp = await app.inject({
    method: 'GET',
    url: '/.well-known/oauth-protected-resource',
  })
  assert.equal(wellKnownMcp.statusCode, 200)
  assert.equal(wellKnownMcp.json().resource, 'https://api.example.test/mcp')
  assert.equal(
    wellKnownMcp.json()['x-nessie-device-authorization'].device_authorization_endpoint,
    'https://api.example.test/api/v1/integrations/mcp/auth/device',
  )

  const wellKnownClient = await app.inject({
    method: 'GET',
    url: '/.well-known/oauth-client',
  })
  assert.equal(wellKnownClient.statusCode, 200)
  assert.deepEqual(wellKnownClient.json().redirect_uris, [
    'https://api.example.test/api/v1/integrations/mcp/oauth/callback',
  ])

  // /mcp preserves agentCredential config and refuses session-only callers with 401
  const mcpRes = await app.inject({ method: 'POST', payload: {}, url: '/mcp' })
  assert.equal(mcpRes.statusCode, 401)
  assert.equal(mcpRes.json().error.code, 'AGENT_CREDENTIAL_REQUIRED')
  assert.match(
    String(mcpRes.headers['www-authenticate'] ?? ''),
    /resource_metadata="https:\/\/api\.example\.test\/\.well-known\/oauth-protected-resource"/,
  )

  // Canonical /api/v1/integrations/* route reaches handler
  const search = await app.inject({
    method: 'POST',
    payload: { query: 'loch ness' },
    url: '/api/v1/integrations/web-search',
  })
  assert.equal(search.statusCode, 503)
  assert.equal(search.json().error.code, 'WEB_SEARCH_UNCONFIGURED')

  // Greenfield: legacy unversioned paths are 404
  for (const legacyUrl of [
    '/api/apps',
    '/api/mcp/tools',
    '/api/dashboards',
    '/api/web-search',
    '/api/integrations/products',
    '/api/agent-app-connection-requests/00000000-0000-4000-8000-000000000001',
  ]) {
    const legacy = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(legacy.statusCode, 404, `${legacyUrl} should be 404`)
  }
})
