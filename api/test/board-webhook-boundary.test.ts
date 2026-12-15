import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'
import { resolveBoardSourceAdapter } from '@nessie/board-sources'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('public callbacks preserve signed formatting and remain globally rate limited', async (t) => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const token = randomUUID(), secret = 'synthetic-signing-key'
  const jobs: string[] = []
  let successful = false
  t.after(async () => {
    try {
      if (successful) await prisma.queueJob.deleteMany({ where: { id: { in: jobs } } })
      else t.diagnostic(`Retained synthetic callback fixture jobs: ${JSON.stringify(jobs)}`)
    } finally { await Promise.all([app.close(), prisma.$disconnect()]) }
  })
  registerBoardSourceAdaptersFromEnv({ NESSIE_BOARD_LINEAR_WEBHOOK_SECRET: secret })
  let authenticated = 0
  registerGlobalAuthHook(app, { prisma, authenticateRequest: (async () => { authenticated += 1; return null }) as never,
    config: { api: { rateLimit: {
      boardSourceWebhookIp: { max: 1, windowMs: 60_000 }, publicRouteIp: { max: 2, windowMs: 60_000 },
    } } } as never,
    rateLimiter: new RateLimiter(prisma, { error: () => {} }),
  })
  registerRawBodyJsonParser(app)
  registerBoardSourceWebhookRoutes(app, { prisma } as unknown as RouteDeps)
  // Unique socket IP avoids shared rate-limit buckets, including adjacent suites.
  const remoteAddress = `fd00:${randomUUID().slice(0, 4)}::1`
  assert.equal((await app.inject({ method: 'HEAD', url: `/api/board-sources/webhooks/linear/${token}`, remoteAddress })).statusCode, 200)
  const raw = '{\n "action" : "update", "data" : {"id":"issue-fixture"}, "webhookTimestamp": ' + Date.now() + '\n}'
  const signature = createHmac('sha256', secret).update(raw).digest('hex')
  const response = await app.inject({ method: 'POST', url: `/api/board-sources/webhooks/linear/${token}`, remoteAddress,
    payload: raw, headers: { 'content-type': 'application/json', 'linear-signature': signature } })
  assert.equal(response.statusCode, 202)
  const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: { startsWith: `board-source-webhook:linear:${token}:` } } })
  jobs.push(job.id)
  const payload = job.payload as { rawBody: string; headers: Record<string, string> }
  assert.equal(payload.rawBody, raw)
  assert.equal(resolveBoardSourceAdapter('linear').verifyWebhook({ provider: 'linear', ...payload }, { signingSecret: secret }), true)
  assert.equal(authenticated, 0)
  assert.equal((await app.inject({ method: 'HEAD', url: '/api/board-sources/webhooks/linear', remoteAddress })).statusCode, 200)
  assert.equal((await app.inject({ method: 'HEAD', url: '/api/board-sources/webhooks/linear', remoteAddress })).statusCode, 429)
  successful = true
})

test('every callback variant explicitly opts into public admission and parser-less intake fails closed', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const routes: Array<{ method: unknown; url: string; public: unknown }> = []
  app.addHook('onRoute', (route) => { routes.push({ method: route.method, url: route.url, public: route.config?.public }) })
  const prisma = { queueJob: { create: async () => { assert.fail('parser-less callbacks cannot enqueue') } } }
  registerBoardSourceWebhookRoutes(app, { prisma } as unknown as RouteDeps)
  assert.deepEqual(routes, [
    { method: 'HEAD', url: '/api/board-sources/webhooks/:provider/:token', public: true },
    { method: 'HEAD', url: '/api/board-sources/webhooks/:provider', public: true },
    { method: 'POST', url: '/api/board-sources/webhooks/:provider/:token', public: true },
    { method: 'POST', url: '/api/board-sources/webhooks/:provider', public: true },
  ])
  const response = await app.inject({ method: 'POST', url: '/api/board-sources/webhooks/linear/synthetic',
    payload: { action: 'update', data: { id: 'synthetic' } } })
  assert.equal(response.statusCode, 500)
})
