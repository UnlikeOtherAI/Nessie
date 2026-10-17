import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:net'
import { navigationPrerequisite } from './navigation-prerequisites.mjs'

test('no database and malformed database URLs are blocked without exposing connection credentials', async () => {
  assert.deepEqual(await navigationPrerequisite(''), { status: 'blocked', reason: 'DATABASE_URL is not set' })
  const malformed = await navigationPrerequisite('private-value')
  assert.equal(malformed.status, 'blocked')
  assert.equal(malformed.reason.includes('private-value'), false)
})
test('an unreachable database is blocked, and a listening prerequisite admits execution', async () => {
  const server = createServer((socket) => socket.end())
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const url = `postgresql://127.0.0.1:${port}/navigation`
  assert.deepEqual(await navigationPrerequisite(url), { status: 'ready' })
  await new Promise((resolve) => server.close(resolve))
  assert.equal((await navigationPrerequisite(url)).status, 'blocked')
})
