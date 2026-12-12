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
import { inferenceSection, type InferenceSectionDeps } from '../src/sections/inference/index.js'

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
