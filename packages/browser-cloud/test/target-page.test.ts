import assert from 'node:assert/strict'
import test from 'node:test'

import { createBrowserPageClient } from '../src/target-page.js'
import { actInBrowser, observeBrowser } from '../src/browser-actions.js'

test('a page action and observation stay on their attached target despite legacy selection changes', async () => {
  const requests: Array<{ method: string; sessionId: string }> = []
  let legacySelection = 'session-a'
  const transport = {
    call: async (method: string, _params: Record<string, unknown>, options?: { sessionId: string }) => {
      const sessionId = options?.sessionId ?? legacySelection
      requests.push({ method, sessionId })
      if (method === 'Page.getNavigationHistory') {
        return { currentIndex: 0, entries: [{ url: `https://example.com/${sessionId}`, title: sessionId }] }
      }
      if (method === 'Accessibility.getFullAXTree') return { nodes: [] }
      return {}
    },
  }
  const a = createBrowserPageClient(transport, 'session-a')
  const b = createBrowserPageClient(transport, 'session-b')
  legacySelection = 'session-unowned'
  await Promise.all([
    actInBrowser(a, { action: 'navigate', url: 'https://example.com/a' }),
    actInBrowser(b, { action: 'navigate', url: 'https://example.com/b' }),
  ])
  const [observedA, observedB] = await Promise.all([observeBrowser(a), observeBrowser(b)])
  assert.equal(observedA.title, 'session-a')
  assert.equal(observedB.title, 'session-b')
  assert.deepEqual(requests.filter((request) => request.method === 'Page.navigate'), [
    { method: 'Page.navigate', sessionId: 'session-a' },
    { method: 'Page.navigate', sessionId: 'session-b' },
  ])
  assert.equal(requests.some((request) => request.sessionId === 'session-unowned'), false)
})

test('a page channel refuses browser-wide, sibling and arbitrary-script commands before transport', async () => {
  let calls = 0
  const page = createBrowserPageClient({ call: async () => { calls += 1; return {} } }, 'page')
  for (const method of [
    'Target.getTargets', 'Target.attachToTarget', 'Target.closeTarget',
    'Browser.close', 'Storage.getCookies', 'Network.getAllCookies', 'Runtime.evaluate',
  ]) {
    await assert.rejects(page.call(method), /unavailable through a browser page channel/u)
  }
  assert.equal(calls, 0)
  assert.equal('close' in page, false)
  assert.equal('attachToPage' in page, false)
})

test('an unattached target cannot create a page channel', () => {
  assert.throws(() => createBrowserPageClient({ call: async () => ({}) }, ''), /No browser target/u)
})
