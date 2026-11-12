import assert from 'node:assert/strict'
import test from 'node:test'
import { enqueueQueueJob } from '@nessie/db'
import { BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC } from '@nessie/schemas'
import { fixture } from './board-source-webhook.fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bad signature cannot reserve a delivery ID ahead of its valid delivery', async t => {
  const s = await fixture(t, 1)
  const token = s.tokens[0]!
  assert.equal((await s.send(token, s.rawBody, s.headersFor(s.rawBody, token, 'invalid'))).statusCode, 202)
  assert.equal((await s.read(s.rawBody, token)).length, 0)
  assert.equal((await s.send(token)).statusCode, 202)
  const jobs = await s.read(s.rawBody, token)
  assert.equal(jobs.length, 1)
  await s.send(token)
  assert.deepEqual(await s.read(s.rawBody, token), jobs)
  s.done()
})

databaseTest('Jira body hashes separate events and tokens isolate identical issue IDs', async t => {
  const s = await fixture(t, 2, 'jira')
  for (const token of s.tokens) {
    assert.equal((await s.send(token)).statusCode, 202)
    await s.send(token)
    const jobs = await s.read(s.rawBody, token)
    assert.equal(jobs.length, 1)
    assert.deepEqual((jobs[0]!.payload as { sourceEpochs: object }).sourceEpochs,
      { [s.ids[s.tokens.indexOf(token)]!]: s.epoch.id })
  }
  const later = s.rawBody.replace('jira:issue_updated', 'jira:issue_deleted')
  assert.equal((await s.send(s.tokens[0], later)).statusCode, 202)
  assert.equal((await s.read(later, s.tokens[0])).length, 1)
  s.done()
})

for (const validLegacy of [false, true]) databaseTest(
  `legacy ${validLegacy ? 'valid' : 'forged'} receipt retains original epochs without blocking authenticated admission`, async t => {
    const s = await fixture(t, 105)
    const key = s.legacyKeyFor()
    for (const [index, ids] of [s.ids.slice(0, 100), s.ids.slice(100)].entries()) {
      const pageKey = index ? `${key}:after:${s.ids[99]}` : key
      s.keys.add(pageKey)
      await enqueueQueueJob(s.prisma, { topic: BOARD_SOURCE_WEBHOOK_PROCESS_TOPIC, idempotencyKey: pageKey,
        payload: { provider: 'github', rawBody: s.rawBody, headers: s.headersFor(s.rawBody, undefined,
          validLegacy ? s.secret : 'forged'), sourceEpochs: Object.fromEntries(ids.map(id => [id, s.epoch.id])) } })
    }
    const next = await s.prisma.boardSourceAuthorityEpoch.create({ data: s.epochData })
    await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id },
      data: { currentAuthorityEpochId: next.id } })
    assert.equal((await s.send()).statusCode, 202)
    const jobs = await s.read()
    assert.equal(jobs.length, 2)
    assert.deepEqual(Object.assign({}, ...jobs.map(job => (job.payload as { sourceEpochs: object }).sourceEpochs)),
      Object.fromEntries(s.ids.map(id => [id, s.epoch.id])), 'never borrow the reconnected epoch')
    assert.equal(await s.prisma.queueJob.count({ where: { idempotencyKey: { in: [...s.keys] } } }), 4,
      'legacy jobs and receipts remain intact')
    s.done()
  })
