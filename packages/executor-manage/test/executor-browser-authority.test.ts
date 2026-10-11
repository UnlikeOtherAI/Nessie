import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { assertExecutorBrowserAuthority } from '../src/executor-browser-authority.js'

const actorUserId = randomUUID(), agentId = randomUUID(), threadId = randomUUID()
const facts = { descriptor: { browserTargets: [{ handle: 'chrome', label: 'Work', mode: 'managed',
  engine: 'chrome', localExtraction: false }] }, operationKey: 'mcp.call', owner: { actorUserId, agentId }, threadId }
const payload = { args: { server: 'chrome' }, browserAuthority: { actorUserId, agentId, threadId } }
test('browser authority must match exact requester, agent and conversation at admission and replay', () => {
  assert.equal(assertExecutorBrowserAuthority(facts, payload), true)
  for (const field of ['actorUserId', 'agentId', 'threadId']) {
    assert.throws(() => assertExecutorBrowserAuthority(facts,
      { ...payload, browserAuthority: { ...payload.browserAuthority, [field]: randomUUID() } }))
  }
  assert.throws(() => assertExecutorBrowserAuthority(facts, { args: payload.args }))
  assert.throws(() => assertExecutorBrowserAuthority(facts,
    { ...payload, browserAuthority: { ...payload.browserAuthority, credentials: 'canary' } }))
})
test('ordinary MCP and coding tools cannot impersonate a configured browser', () => {
  assert.equal(assertExecutorBrowserAuthority(facts, { args: { server: 'ordinary' } }), false)
  assert.throws(() => assertExecutorBrowserAuthority(facts, { ...payload, args: { server: 'ordinary' } }))
  assert.throws(() => assertExecutorBrowserAuthority({ ...facts, operationKey: 'mcp.tools' }, payload))
})
