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
  const unchanged = { scrub: (text: string) => text }
  const [observedA, observedB] = await Promise.all([observeBrowser(a, unchanged), observeBrowser(b, unchanged)])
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

// The channel answers "is this a password field" from the DOM agent on its own
// target, as a yes or a no; the read behind it is not a command the channel
// will run for anybody.
test('a page channel tells a password field by its DOM element, and nothing more', async () => {
  const described: Array<{ sessionId: string | undefined; backendNodeId: unknown }> = []
  const nodes: Record<number, Record<string, unknown> | 'gone'> = {
    1: { localName: 'input', nodeName: 'INPUT', attributes: ['name', 'pw', 'type', 'PassWord'] },
    2: { localName: 'input', nodeName: 'INPUT', attributes: ['type', 'text'] },
    3: { localName: 'div', nodeName: 'DIV', attributes: ['role', 'textbox', 'type', 'password'] },
    4: 'gone',
  }
  const page = createBrowserPageClient({
    call: async (method, params, options) => {
      if (method !== 'DOM.describeNode') return {}
      described.push({ sessionId: options?.sessionId, backendNodeId: params.backendNodeId })
      const node = nodes[params.backendNodeId as number]
      if (node === 'gone') throw new Error('No node with given id found')
      return { node }
    },
  }, 'page-session')

  assert.equal(await page.isPasswordField(1), true, 'the type attribute matches as HTML does, ignoring case')
  assert.equal(await page.isPasswordField(2), false)
  assert.equal(await page.isPasswordField(3), false, 'an element that is not an input is not a password field')
  assert.equal(await page.isPasswordField(4), true, 'a node that cannot be described is withheld')
  assert.ok(described.every((entry) => entry.sessionId === 'page-session'))
  await assert.rejects(page.call('DOM.describeNode', { backendNodeId: 1 }), /unavailable through a browser page channel/u)
})
