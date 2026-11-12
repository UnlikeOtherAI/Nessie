import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { fixture } from './board-source-webhook.fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Jira null-container token selects beyond twenty and retains epochs on retry', async t => {
  const s = await fixture(t, 25, 'jira')
  const token = s.tokens[24]!
  assert.equal((await s.send(token)).statusCode, 202)
  const [first] = await s.read(s.rawBody, token)
  assert.ok(first)
  assert.deepEqual((first.payload as { sourceEpochs: unknown }).sourceEpochs, { [s.ids[24]!]: s.epoch.id })
  const next = await s.prisma.boardSourceAuthorityEpoch.create({ data: s.epochData })
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id },
      data: { currentAuthorityEpochId: next.id } })
  await s.send(token)
  assert.deepEqual(await s.read(s.rawBody, token), [first])
  const invalid = randomUUID()
  assert.equal((await s.send(invalid)).statusCode, 202)
  assert.equal((await s.read(s.rawBody, invalid)).length, 0)
  assert.equal((await s.send()).statusCode, 202)
  assert.equal((await s.read()).length, 0)
  s.done()
})

databaseTest('105 signed shared targets persist all pages atomically and collapse duplicates', async t => {
  const s = await fixture(t, 105)
  assert.equal((await s.send()).statusCode, 202)
  const jobs = await s.read()
  assert.equal(jobs.length, 2)
  const epochs = jobs.map(job => (job.payload as { sourceEpochs: Record<string, string> }).sourceEpochs)
  assert.deepEqual(epochs.map(page => Object.keys(page).length), [100, 5])
  assert.deepEqual(Object.assign({}, ...epochs), Object.fromEntries(s.ids.map(id => [id, s.epoch.id])))
  await s.send()
  assert.deepEqual(await s.read(), jobs)
  s.done()
})

databaseTest('second-page failure rolls back every receipt; a normal retry delivers all targets', async t => {
  const s = await fixture(t, 105)
  s.failAt(2)
  assert.equal((await s.send()).statusCode, 500)
  assert.equal((await s.read()).length, 0, 'the first receipt must roll back too')
  s.failAt(0)
  assert.equal((await s.send()).statusCode, 202)
  const jobs = await s.read()
  assert.equal(jobs.length, 2)
  assert.equal(jobs.flatMap(job => Object.keys((job.payload as { sourceEpochs: object }).sourceEpochs)).length, 105)
  s.done()
})
