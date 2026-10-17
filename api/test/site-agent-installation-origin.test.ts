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
