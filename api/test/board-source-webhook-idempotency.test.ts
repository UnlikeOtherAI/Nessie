import assert from 'node:assert/strict'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'

import { registerBoardSourceAdaptersFromEnv } from '@nessie/board-source-providers'

import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * The intake route is the only place a provider retry can be collapsed.
 *
 * `applyInboundItem` serialises two appliers of one item, but two jobs still
 * mean two full re-reads of the provider's API and two chances to interleave,
 * so the enqueue carries the delivery id as its idempotency key — and where a
 * provider gives none, a hash of the body it re-sent (audit 9.1,
 * docs/standards/horizontal-scaling/overview.md § 3).
 *
 * DB-backed because the coalescing lives in `queue_jobs`' unique index on
 * `idempotency_key`: a stub would only prove we passed an argument. Every
 * assertion names an exact key, because this database is shared and a prefix
 * count would be a global count.
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const buildApp = async (prisma: PrismaClient) => {
  const app = Fastify()
  registerRawBodyJsonParser(app)
  registerBoardSourceWebhookRoutes(app, { prisma } as unknown as RouteDeps)
  try {
    await app.ready()
    return app
  } catch (error) {
    await app.close()
    throw error
  }
}

const jobsWithKey = (prisma: PrismaClient, key: string) =>
  prisma.queueJob.count({ where: { idempotencyKey: key } })

runDatabaseTest('a redelivered webhook with the same delivery id is one job', async (t) => {
  const secret = `linear-idempotency-${randomUUID()}`
  registerBoardSourceAdaptersFromEnv({ NESSIE_BOARD_LINEAR_WEBHOOK_SECRET: secret })
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const app = await buildApp(prisma)
  t.after(() => app.close())
  const suffix = randomUUID()
  const [tokenA, tokenB] = [`a-${suffix}`, `b-${suffix}`]
  const webhookId = `wh-${suffix}`
  const timestamp = Date.now()
  const payload = {
    action: 'update',
    webhookId,
    webhookTimestamp: timestamp,
    data: { id: 'issue-1', teamId: 'team-1' },
  }
  const raw = JSON.stringify(payload)
  const signature = createHmac('sha256', secret).update(raw).digest('hex')
  const delivery = `${webhookId}:issue-1:${timestamp}`
  const keyA = `board-source-webhook:linear:${tokenA}:${delivery}`
  const keyB = `board-source-webhook:linear:${tokenB}:${delivery}`
  let successful = false
  try {
    // Forged unsigned requests answer 202 and never enqueue a job.
    const forged = await app.inject({
      method: 'POST',
      url: `/api/board-sources/webhooks/linear/${tokenA}`,
      headers: { 'content-type': 'application/json', 'linear-signature': '0'.repeat(64) },
      payload: raw,
    })
    assert.equal(forged.statusCode, 202)
    assert.equal(await jobsWithKey(prisma, keyA), 0, 'forged webhook must not write to queue_jobs')

    for (const attempt of [1, 2, 3]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/board-sources/webhooks/linear/${tokenA}`,
        headers: { 'content-type': 'application/json', 'linear-signature': signature },
        payload: raw,
      })
      assert.equal(response.statusCode, 202, `attempt ${attempt}`)
    }

    assert.equal(
      await jobsWithKey(prisma, keyA),
      1,
      'three deliveries of one webhook are one job, keyed on the provider’s own '
        + 'delivery identity rather than a clock reading',
    )

    // The same action delivered to a *second* source's callback must still
    // enqueue: Trello sends one action id to every webhook watching a board,
    // and only the token says which source can verify it.
    const scoped = await app.inject({
      method: 'POST',
      url: `/api/board-sources/webhooks/linear/${tokenB}`,
      headers: { 'content-type': 'application/json', 'linear-signature': signature },
      payload: raw,
    })
    assert.equal(scoped.statusCode, 202)
    assert.equal(await jobsWithKey(prisma, keyB), 1, 'a second callback token is a second job')
    successful = true
  } finally {
    if (successful) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: [keyA, keyB] } } })
    else t.diagnostic(`Retained synthetic webhook fixture keys: ${JSON.stringify([keyA, keyB])}`)
  }
})

runDatabaseTest('a provider with no delivery id falls back to the body hash', async (t) => {
  registerBoardSourceAdaptersFromEnv({
    NESSIE_BOARD_JIRA_CLIENT_ID: 'jira-test-client',
    NESSIE_BOARD_JIRA_CLIENT_SECRET: 'jira-test-secret',
  })
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const app = await buildApp(prisma)
  t.after(() => app.close())
  const token = `site-${randomUUID()}`
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `jira-wh-${suffix}` } })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const user = await prisma.user.create({
    data: { email: `jira-wh-${suffix}@test.local`, displayName: 'Jira fixture' },
  })
  const conn = await prisma.boardSourceConnection.create({
    data: {
      organizationId: org.id,
      ownerUserId: user.id,
      provider: 'jira',
      externalAccountId: `acc-${suffix}`,
      externalTenantId: `tenant-${suffix}`,
    },
  })
  const source = await prisma.boardSource.create({
    data: {
      organizationId: org.id,
      projectId: project.id,
      connectionId: conn.id,
      provider: 'jira',
      name: `Jira fixture ${suffix.slice(0, 6)}`,
      containerKey: `KEY-${suffix.slice(0, 6)}`,
      container: {},
      webhookTokenHash: tokenHash,
      createdByUserId: user.id,
    },
  })
  // Jira sends no delivery id at all, so the bytes it re-sent are the identity.
  const payload = {
    webhookEvent: 'jira:issue_updated',
    timestamp: 1_757_000_000_000,
    issue: { id: randomUUID(), fields: { project: { key: `KEY-${suffix.slice(0, 6)}` } } },
  }
  const later = { ...payload, timestamp: 1_757_000_000_001 }
  const keyFor = (body: unknown) =>
    `board-source-webhook:jira:${token}:body:${
      createHash('sha256').update(JSON.stringify(body)).digest('hex')
    }`
  let successful = false
  try {
    for (const attempt of [1, 2]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/board-sources/webhooks/jira/${token}`,
        payload,
      })
      assert.equal(response.statusCode, 202, `attempt ${attempt}`)
    }
    assert.equal(await jobsWithKey(prisma, keyFor(payload)), 1, 'a repeated body is one delivery')

    // A genuinely different event on the same source is a different job.
    const other = await app.inject({
      method: 'POST',
      url: `/api/board-sources/webhooks/jira/${token}`,
      payload: later,
    })
    assert.equal(other.statusCode, 202)
    assert.equal(await jobsWithKey(prisma, keyFor(later)), 1)
    successful = true
  } finally {
    const keys = [keyFor(payload), keyFor(later)]
    if (successful) await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: keys } } })
    else t.diagnostic(`Retained synthetic webhook fixture keys: ${JSON.stringify(keys)}`)
    await prisma.boardSource.deleteMany({ where: { id: source.id } })
    await prisma.boardSourceConnection.deleteMany({ where: { id: conn.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.organization.deleteMany({ where: { id: org.id } })
  }
})
