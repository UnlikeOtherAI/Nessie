import assert from 'node:assert/strict'
import test from 'node:test'

import { siteAgentOrigin, SiteAgentInstallationError } from '../src/services/site-agent-installations.js'

test('site installation accepts only an exact secure frontend origin', () => {
  assert.equal(siteAgentOrigin('https://example.com'), 'https://example.com')
  assert.equal(siteAgentOrigin('https://example.com/'), 'https://example.com')
  for (const value of [
    'http://example.com',
    'https://example.com/path',
    'https://example.com?ticket=secret',
    'https://example.com#fragment',
    'https://user:pass@example.com',
    'https://example.com.evil.test/path',
    'https://example.com:443',
    'not-a-url',
  ]) {
    assert.throws(() => siteAgentOrigin(value), (error) =>
      error instanceof SiteAgentInstallationError && error.code === 'SITE_AGENT_ORIGIN_INVALID', value)
  }
})

test('explicit local mode admits only exact loopback HTTP origins', () => {
  for (const origin of ['http://localhost:5455', 'http://127.0.0.1:5455', 'http://[::1]:5455']) {
    assert.throws(() => siteAgentOrigin(origin))
    assert.equal(siteAgentOrigin(origin, true), origin)
  }
  for (const origin of ['http://192.168.1.90:5455', 'http://localhost.evil.test:5455',
    'http://localhost:5455/private', 'http://localhost:5455?token=private']) {
    assert.throws(() => siteAgentOrigin(origin, true))
  }
})
