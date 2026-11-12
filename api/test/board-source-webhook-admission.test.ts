import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerBoardSourceAdaptersFromEnv, clearBoardSourceAdapters } from '@nessie/board-source-providers'
import { sealSecret } from '@nessie/runtime'
import { registerRawBodyJsonParser } from '../src/lib/raw-body-json-parser.js'
import { registerBoardSourceWebhookRoutes } from '../src/routes/board-sources/webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'
import { encryptionSecret, fixture, publicApiUrl } from './board-source-webhook.fixture.js'

test('malformed, unsigned and bad shared signatures never access source inventory or queue', async t => {
  registerBoardSourceAdaptersFromEnv({ NESSIE_BOARD_GITHUB_WEBHOOK_SECRET: 'fixture' })
  const app = Fastify()
  registerRawBodyJsonParser(app)
  let reads = 0
  const prisma = new Proxy({}, { get() { reads += 1; throw new Error('Untrusted request reached storage') } })
  registerBoardSourceWebhookRoutes(app, { prisma } as unknown as RouteDeps)
  t.after(async () => { await app.close(); clearBoardSourceAdapters() })
  for (const payload of ['null', '{}', '{', JSON.stringify({ repository: { full_name: 'org/repo' } })]) {
    for (const signature of [undefined, 'sha256=forged']) {
      const response = await app.inject({ method: 'POST', url: '/api/board-sources/webhooks/github', payload,
        headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) } })
      if (payload === '{') assert.ok(response.statusCode >= 400, response.body)
      else assert.equal(response.statusCode, 202, response.body)
      assert.equal(reads, 0)
    }
  }
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
for (const provider of ['github', 'linear', 'trello'] as const) databaseTest(
  `${provider} real adapter verifies raw bytes and source context before admission`, async t => {
    const s = await fixture(t, 2, provider)
    const token = s.tokens[0]!
    const body = `\n ${s.rawBody}  `
    // Correct JSON reserialization is not the signed byte sequence.
    assert.equal((await s.send(token, body, s.headersFor(s.rawBody, token))).statusCode, 202)
    assert.equal((await s.read(body, token)).length, 0)
    if (provider === 'trello') {
      assert.equal((await s.send(token, body, s.headersFor(body, s.tokens[1]))).statusCode, 202)
      assert.equal((await s.read(body, token)).length, 0, `callback must be ${publicApiUrl} plus the exact token path`)
    } else {
      const registeredSecret = 'fixture-source-registration-secret'
      await s.prisma.boardSource.update({ where: { id: s.ids[0] }, data: {
        webhookSecretCiphertext: sealSecret(encryptionSecret, registeredSecret, 'board-source.webhook'),
      } })
      assert.equal((await s.send(token, body)).statusCode, 202)
      assert.equal((await s.read(body, token)).length, 0, 'app secret cannot replace the registration secret')
      assert.equal((await s.send(token, body, s.headersFor(body, token, registeredSecret))).statusCode, 202)
    }
    if (provider === 'trello') assert.equal((await s.send(token, body)).statusCode, 202)
    const [job] = await s.read(body, token)
    assert.ok(job)
    assert.equal((job.payload as { rawBody: string }).rawBody, body)
    assert.deepEqual((job.payload as { sourceEpochs: object }).sourceEpochs, { [s.ids[0]!]: s.epoch.id })
    assert.ok(!JSON.stringify(job.payload).includes('fixture-source-registration-secret'))
    s.done()
  })

databaseTest('Linear rejects a correctly signed expired timestamp before reserving an ID', async t => {
  const s = await fixture(t, 1, 'linear')
  const body = JSON.stringify({ ...JSON.parse(s.rawBody), webhookTimestamp: Date.now() - 120_000 })
  assert.equal((await s.send(s.tokens[0], body)).statusCode, 202)
  assert.equal((await s.read(body, s.tokens[0])).length, 0)
  s.done()
})
