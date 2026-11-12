import assert from 'node:assert/strict'
import test from 'node:test'
import { assertBrowserbaseUrl, isBrowserbaseHost } from '../src/browserbase-client.js'
import { openPinnedWebSocket } from '../src/pinned-websocket.js'

test('Browserbase endpoints require the exact root or a dot-delimited subdomain', async () => {
  for (const host of ['browserbase.com', 'connect.browserbase.com', 'CONNECT.BROWSERBASE.COM']) {
    assert.equal(isBrowserbaseHost(host), true)
    assert.equal(assertBrowserbaseUrl('wss://' + host + ':443/connect').hostname, host.toLowerCase())
    assert.equal(assertBrowserbaseUrl('https://' + host + ':8443/view').port, '8443')
  }
  let dials = 0
  for (const raw of ['wss://evilbrowserbase.com/x', 'wss://browserbase.com.evil.test/x',
    'wss://browserbase.com@evil.test/x', 'wss://user:pass@connect.browserbase.com/x',
    'http://connect.browserbase.com/x', 'ws://connect.browserbase.com/x', 'file:///browserbase.com']) {
    assert.throws(() => assertBrowserbaseUrl(raw), { code: 'CLOUD_BROWSER_UNTRUSTED_ENDPOINT' })
    await assert.rejects(openPinnedWebSocket(raw, { onMessage: () => {}, onClose: () => {},
      connectImpl: async () => { dials++; throw new Error('Unexpected dial') },
    }), { code: 'CLOUD_BROWSER_UNTRUSTED_ENDPOINT' })
  }
  assert.equal(dials, 0)
})
