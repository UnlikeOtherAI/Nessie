import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerCommsWebhookRoutes } from '../src/routes/comms-webhooks.js'
import { resolveSignedWebhookOrg } from '../src/services/product-webhook-secret.js'
import { getAuthorizationToken } from '../src/services/request-admission.js'
import type { RouteDeps } from '../src/routes/types.js'

test(
  'global auth hook halts route execution when rejecting and ignores spoofed Upgrade header on REST routes',
  async () => {
  const app = Fastify()
  app.decorateRequest('actorContext', null)
  app.decorateRequest('authenticatedState', null)
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff')
    return payload
  })

  const seenTokens: Array<string | null> = []
  registerGlobalAuthHook(app, {
    authenticateRequest: async (request, reply) => {
      seenTokens.push(getAuthorizationToken(request))
      reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'nope' } })
      return null
    },
    authorizeUoaRequest: async () => ({ ok: false as const, statusCode: 401, code: 'AUTH', message: 'nope' }),
    config: { mode: 'local', api: { rateLimit: {} } } as never,
    prisma: {} as PrismaClient,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never,
  })

  let restHandlerRan = false
  app.get('/api/v1/private-rest', async () => {
    restHandlerRan = true
    return { ok: true }
  })
  app.get('/api/v1/ws-allowed', { config: { websocketToken: true } }, async () => ({ ok: true }))

  try {
    const restRes = await app.inject({
      method: 'GET',
      url: '/api/v1/private-rest?token=leaked-query-jwt',
      headers: { upgrade: 'websocket' },
    })
    assert.equal(restRes.statusCode, 401)
    assert.equal(restHandlerRan, false)
    assert.equal(seenTokens[0], null)

    const wsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/ws-allowed?token=ws-query-jwt',
      headers: { upgrade: 'websocket' },
    })
    assert.equal(wsRes.statusCode, 401)
    assert.equal(seenTokens[1], 'ws-query-jwt')
  } finally {
    await app.close()
  }
})

test(
  'comms webhook routes verify Slack signature before challenge echo and Microsoft clientState before enqueue',
  async () => {
  const previousSlackSecret = process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
  process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = 'slack-test-secret'
  const app = Fastify()
  registerRawBodyJsonParser(app)

  let queued = 0
  const prisma = {
    queueJob: {
      create: async () => { queued += 1; return { id: 'job-1' } },
      createMany: async () => { queued += 1; return { count: 1 } },
    },
    commsSubscription: {
      findMany: async () => [{ externalSubscriptionId: 'sub-1', clientState: 'secret-nonce' }],
    },
  } as unknown as PrismaClient

  registerCommsWebhookRoutes(app, { prisma } as RouteDeps)
  try {
    const challengeBody = JSON.stringify({ type: 'url_verification', challenge: 'echo-me' })
    const unsigned = await app.inject({
      method: 'POST',
      url: '/api/comms/webhooks/slack',
      headers: { 'content-type': 'application/json' },
      payload: challengeBody,
    })
    assert.equal(unsigned.statusCode, 401)

    const ts = String(Math.floor(Date.now() / 1000))
    const sig = `v0=${createHmac('sha256', 'slack-test-secret').update(`v0:${ts}:${challengeBody}`).digest('hex')}`
    const signed = await app.inject({
      method: 'POST',
      url: '/api/comms/webhooks/slack',
      headers: {
        'content-type': 'application/json',
        'x-slack-request-timestamp': ts,
        'x-slack-signature': sig,
      },
      payload: challengeBody,
    })
    assert.equal(signed.statusCode, 200)
    assert.deepEqual(signed.json(), { challenge: 'echo-me' })

    const msChallenge = await app.inject({
      method: 'POST',
      url: '/api/comms/webhooks/microsoft?validationToken=ok-token',
    })
    assert.equal(msChallenge.statusCode, 200)
    assert.equal(msChallenge.body, 'ok-token')

    const msBad = await app.inject({
      method: 'POST',
      url: '/api/comms/webhooks/microsoft',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ value: [{ subscriptionId: 'sub-1', clientState: 'wrong-nonce' }] }),
    })
    assert.equal(msBad.statusCode, 401)
    assert.equal(queued, 0)
  } finally {
    if (previousSlackSecret === undefined) delete process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
    else process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = previousSlackSecret
    await app.close()
  }
})

test('resolveSignedWebhookOrg rejects malformed signatures without querying the database', async () => {
  let queried = false
  const prisma = {
    productWebhookSecret: {
      findMany: async () => { queried = true; return [] },
    },
  } as unknown as PrismaClient

  const result = await resolveSignedWebhookOrg(prisma, 'test-key-material-0123456789abcdef', {
    productSlug: 'deepsignal',
    rawBody: Buffer.from('{}'),
    signatureHeader: 'not-a-valid-sha256-header',
  })
  assert.equal(result, null)
  assert.equal(queried, false)
})
