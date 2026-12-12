import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '@nessie/config'

import type { ServerContext } from '../src/platform/server-context.js'
import {
  billingPlatformSection,
  buildBillingPlatformApp,
} from '../src/sections/billing-platform/index.js'

const actorContext = {
  actionContext: { requestId: 'req-billing-platform-test' },
  actor: {
    actorId: '00000000-0000-4000-8000-000000000001',
    actorType: 'user' as const,
    roles: ['owner'],
  },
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
    prisma: prisma as never,
    rateLimiter: {
      guard: async () => ({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
      snapshot: () => ({
        bootedAt: new Date(0).toISOString(),
        checks: 0,
        limited: 0,
        limitedByBucket: {},
        storeErrors: 0,
      }),
      windowSummary: async () => [],
    } as never,
    requireActorContext: () => actorContext as never,
    requireOrgAdmin: () => true,
    requireOwner: () => true,
    requireSuperAdmin: async () => true,
    requireUserActor: () => true,
    teamHostBaseDomain: undefined,
  } as unknown as ServerContext
}

test('billingPlatformSection boots standalone via buildBillingPlatformApp on canonical /api/v1/billing-platform paths', async (t) => {
  const deletedIds: string[] = []
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
    agentMailboxMessage: { count: async () => 0, findMany: async () => [] },
    executionRunner: { findMany: async () => [] },
    feedback: { findMany: async () => [] },
    platformBanner: { findUnique: async () => null },
    platformNewsArticle: {
      deleteMany: async ({ where }: { where: { id: string } }) => {
        deletedIds.push(where.id)
        return { count: 1 }
      },
      findMany: async () => [],
    },
    platformNewsReadState: { findUnique: async () => null },
    pushCredential: { findMany: async () => [] },
    queueJob: { findMany: async () => [], groupBy: async () => [] },
  }
  const serverContext = makeFakeServerContext(prisma)

  const { app } = await buildBillingPlatformApp({
    deps: { ledgerIdentity: null },
    serverContext,
  })
  t.after(() => app.close())

  assert.equal(billingPlatformSection.name, 'billing-platform')
  assert.equal(billingPlatformSection.basePath, '/api/v1/billing-platform')

  // Standalone server shell exposes its own root health & readiness probes.
  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), {
    data: { service: 'api-billing-platform', status: 'ok' },
  })

  const ready = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })
  assert.equal(ready.statusCode, 200)
  assert.equal(ready.json().data.ready, true)
  assert.equal(ready.json().data.service, 'api-billing-platform')

  // Super-admin operational health report under /api/v1/billing-platform/ops/health.
  const opsHealth = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/ops/health',
  })
  assert.equal(opsHealth.statusCode, 200)
  assert.equal(opsHealth.json().data.worker.status, 'down')

  // Feedback read under /api/v1/billing-platform/feedback.
  const feedback = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/feedback',
  })
  assert.equal(feedback.statusCode, 200)
  assert.deepEqual(feedback.json(), { data: [] })

  // Platform announcements & news under /api/v1/billing-platform/*.
  const banner = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/announcements/banner',
  })
  assert.equal(banner.statusCode, 200)
  assert.deepEqual(banner.json(), { data: null })

  const news = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/news',
  })
  assert.equal(news.statusCode, 200)
  assert.deepEqual(news.json(), {
    data: { articles: [], notificationsMuted: false, unreadCount: 0 },
  })

  // DELETE /news/:id returns canonical 204 No Content.
  const articleId = '00000000-0000-4000-8000-000000000099'
  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/v1/billing-platform/news/${articleId}`,
  })
  assert.equal(deleted.statusCode, 204)
  assert.deepEqual(deletedIds, [articleId])

  // Platform push status under /api/v1/billing-platform/push/status.
  const pushStatus = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/push/status',
  })
  assert.equal(pushStatus.statusCode, 200)
  assert.equal(pushStatus.json().data.apns.configured, false)
  assert.equal(pushStatus.json().data.fcm.configured, false)

  // Zod query validation on /ledger/usage rejects invalid enum values cleanly.
  const badUsage = await app.inject({
    method: 'GET',
    url: '/api/v1/billing-platform/ledger/usage?by=invalid',
  })
  assert.equal(badUsage.statusCode, 400)
  assert.equal(badUsage.json().error.code, 'VALIDATION_ERROR')
  assert.equal(badUsage.json().error.field, 'query')

  // Zod query validation on DELETE /ledger/budget rejects missing UUID scopeId.
  const badBudgetDelete = await app.inject({
    method: 'DELETE',
    url: '/api/v1/billing-platform/ledger/budget?scopeType=team&scopeId=not-a-uuid',
  })
  assert.equal(badBudgetDelete.statusCode, 400)
  assert.equal(badBudgetDelete.json().error.code, 'VALIDATION_ERROR')
  assert.equal(badBudgetDelete.json().error.field, 'query')

  // Greenfield: legacy unversioned paths are gone (no compat aliases).
  for (const legacyUrl of [
    '/api/health',
    '/api/health/ready',
    '/api/ops/health',
    '/api/admin/overview',
    '/api/billing/capability',
    '/api/ledger/usage',
    '/api/feedback',
    '/api/announcements/banner',
    '/api/news',
    '/api/platform/announcements',
    '/api/platform/push/status',
  ]) {
    const res = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(res.statusCode, 404, `expected 404 for legacy path ${legacyUrl}`)
    assert.equal(res.json().error.code, 'NOT_FOUND')
  }
})
