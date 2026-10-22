import assert from 'node:assert/strict'
import test from 'node:test'
import { issueSiteAgentSessionHandoff, readSiteAgentSessionHandoff } from '../src/services/site-agent-session-handoff.js'

const target = { installationId: '78000000-0000-4000-8000-000000000011', hostOrigin: 'https://site.example.test' }
const value = { ...target, subject: 'person', organizationId: 'org', teamId: 'team', code: 'a'.repeat(43) }
test('site handoffs are confidential, exact-scope, purpose-bound and expire after sixty seconds', () => {
  const token = issueSiteAgentSessionHandoff(value, 'secret', 1000)
  assert.ok(!token.includes(value.code))
  assert.deepEqual(readSiteAgentSessionHandoff(token, target, 'secret', 1000), { ...value, expiresAt: 61000 })
  for (const changed of [{ ...target, hostOrigin: 'https://other.example.test' },
    { ...target, installationId: '78000000-0000-4000-8000-000000000012' }]) {
    assert.equal(readSiteAgentSessionHandoff(token, changed, 'secret', 1000), null)
  }
  assert.equal(readSiteAgentSessionHandoff(token, target, 'wrong', 1000), null)
  assert.equal(readSiteAgentSessionHandoff(token + 'x', target, 'secret', 1000), null)
  assert.equal(readSiteAgentSessionHandoff(token, target, 'secret', 61000), null)
})
