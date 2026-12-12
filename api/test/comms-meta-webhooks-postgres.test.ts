import assert from 'node:assert/strict'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'

import { registerCommsMetaWebhookRoutes } from '../src/sections/comms/routes/comms-meta-webhooks.js'
import { resolveGlobalRateLimitBucket } from '../src/routes/auth-rate-limit.js'
import { fakeMetaRuntime, META_APP, metaApp } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const deliveryBody = () => JSON.stringify({
  object: 'page',
  entry: [{ id: '1234567890', time: Date.now(), messaging: [{
    sender: { id: '9876543210' }, recipient: { id: '1234567890' }, timestamp: Date.now(),
    message: { mid: `m_${randomUUID()}`, text: 'Grüß Gott! Habt ihr morgen offen? 😊' },
  }] }],
})

const sign = (body: string, secret = META_APP.appSecret) =>
  `sha256=${createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest('hex')}`

const keyOf = (body: string) =>
  `comms-meta-webhook:${createHash('sha256').update(Buffer.from(body, 'utf8')).digest('hex')}`

const withWebhookApp = async (
  meta: ReturnType<typeof fakeMetaRuntime> | null,
  run: (app: ReturnType<typeof metaApp>, prisma: PrismaClient) => Promise<void>,
) => {
  const prisma = new PrismaClient()
  const app = metaApp()
  await app.register(async (scoped) => {
    registerCommsMetaWebhookRoutes(scoped, { prisma } as never, meta)
  }, { prefix: '/api/v1/comms' })
  try {
    await run(app, prisma)
  } finally {
    await app.close()
    await prisma.$disconnect()
  }
}

databaseTest('an unsigned or wrongly signed delivery is refused and nothing is queued', async () => {
  await withWebhookApp(fakeMetaRuntime(), async (app, prisma) => {
    const body = deliveryBody()
    try {
      const unsigned = await app.inject({
        method: 'POST', url: '/api/v1/comms/webhooks/meta', payload: body,
        headers: { 'content-type': 'application/json' },
      })
      assert.equal(unsigned.statusCode, 403)
      const wrong = await app.inject({
        method: 'POST', url: '/api/v1/comms/webhooks/meta', payload: body,
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body, 'someone-elses-secret') },
      })
      assert.equal(wrong.statusCode, 403)
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: keyOf(body) } }), 0)
    } finally {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: keyOf(body) } })
    }
  })
})

databaseTest('a signed delivery is queued once, however often Meta sends it', async () => {
  await withWebhookApp(fakeMetaRuntime(), async (app, prisma) => {
    const body = deliveryBody()
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const accepted = await app.inject({
          method: 'POST', url: '/api/v1/comms/webhooks/meta', payload: body,
          headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body) },
        })
        assert.equal(accepted.statusCode, 200)
        assert.equal(accepted.body, 'EVENT_RECEIVED')
      }
      const jobs = await prisma.queueJob.findMany({ where: { idempotencyKey: keyOf(body) } })
      assert.equal(jobs.length, 1)
      assert.equal(jobs[0]!.topic, 'comms.meta.webhook')
      assert.equal((jobs[0]!.payload as { rawBody: string }).rawBody, body, 'the exact bytes are queued')
    } finally {
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: keyOf(body) } })
    }
  })
})

databaseTest('the subscription handshake echoes the challenge as plain text, and only with the token', async () => {
  await withWebhookApp(fakeMetaRuntime(), async (app) => {
    const answered = await app.inject({
      method: 'GET',
      url: `/api/v1/comms/webhooks/meta?hub.mode=subscribe&hub.verify_token=${META_APP.webhookVerifyToken}&hub.challenge=1158201444`,
    })
    assert.equal(answered.statusCode, 200)
    assert.equal(answered.body, '1158201444')
    assert.match(String(answered.headers['content-type']), /^text\/plain/)
    const refused = await app.inject({
      method: 'GET', url: '/api/v1/comms/webhooks/meta?hub.mode=subscribe&hub.verify_token=guess&hub.challenge=1',
    })
    assert.equal(refused.statusCode, 403)
  })
})

databaseTest('an unconfigured deployment has no Meta webhook', async () => {
  await withWebhookApp(null, async (app) => {
    const body = deliveryBody()
    assert.equal((await app.inject({
      method: 'POST', url: '/api/v1/comms/webhooks/meta', payload: body,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body) },
    })).statusCode, 404)
    assert.equal((await app.inject({ method: 'GET', url: '/api/v1/comms/webhooks/meta?hub.mode=subscribe' })).statusCode, 404)
  })
})

test('the Meta webhook shares the comms webhook rate-limit bucket', () => {
  assert.equal(resolveGlobalRateLimitBucket({
    isPublic: true, method: 'POST', routePath: '/api/v1/comms/webhooks/meta',
  }), 'commsWebhookIp')
})
