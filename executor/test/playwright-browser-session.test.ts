import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { Browser, BrowserContext } from 'playwright'
import { PlaywrightBrowserSession } from '../src/playwright-browser-session.js'

const config = { handle: 'work-browser', label: 'Work', mode: 'cdp' as const, engine: 'chromium' as const,
  endpoint: 'http://localhost:9222', localExtraction: false as const }
const authority = { actorUserId: randomUUID(), agentId: randomUUID(), threadId: randomUUID() }
const fixture = () => {
  const frame = {}
  const page = Object.assign(new EventEmitter(), { mainFrame: () => frame, isClosed: () => false, url: () => 'https://example.com' })
  let contexts = 0, closed = 0, disconnected = 0
  const context = Object.assign(new EventEmitter(), { pages: () => [page], close: async () => { closed++ } })
  const browser = { newContext: async () => { contexts++; return context }, close: async () => { disconnected++ } }
  const session = new PlaywrightBrowserSession(config, '/unused', { connect: async () => browser as unknown as Browser })
  session.claim(authority)
  return { session, frame, page, context, browser, counts: () => ({ contexts, closed, disconnected }) }
}
test('every call claims one exact person, agent and conversation without taking external pages', async () => {
  const f = fixture()
  try {
    await f.session.getContext()
    assert.equal(f.counts().contexts, 1)
    for (const key of ['actorUserId', 'agentId', 'threadId']) {
      assert.throws(() => f.session.claim({ ...authority, [key]: randomUUID() }), /BROWSER_BUSY/)
    }
    f.session.claim(authority)
    assert.equal(await f.session.getContext(), f.context)
  } finally { await f.session.stop() }
  assert.deepEqual(f.counts(), { contexts: 1, closed: 1, disconnected: 1 })
})
test('observations bind exact document and upstream target fields, then are consumed before action', async () => {
  const f = fixture()
  try {
    await f.session.getContext()
    const tab = f.session.tabs()[0]!
    assert.throws(() => f.session.resolve(tab.tabId, tab.tabVersion, true), /OBSERVATION_STALE/)
    const selected = f.session.resolve(tab.tabId, tab.tabVersion, false)
    f.session.observed(selected.page, '- button "Go" [ref=e7]\n- textbox [ref=e8]')
    for (const args of [{ target: 'e7' }, { startTarget: 'e7', endTarget: 'e8' }, { fields: [{ target: 'e8' }] }]) {
      f.session.requireObservedTargets(selected.page, args)
    }
    for (const args of [{ target: '#guessed' }, { startTarget: 'e7', endTarget: 'e999' }, { fields: [{ target: 'e999' }] }]) {
      assert.throws(() => f.session.requireObservedTargets(selected.page, args), /TARGET_NOT_OBSERVED/)
    }
    f.session.invalidate(selected.page)
    assert.throws(() => f.session.resolve(tab.tabId, tab.tabVersion, true), /OBSERVATION_STALE/)
    f.page.emit('framenavigated', f.frame)
    assert.throws(() => f.session.verify(selected.page, tab.tabVersion), /DOCUMENT_CHANGED/)
    assert.throws(() => f.session.resolve(tab.tabId, tab.tabVersion, false), /DOCUMENT_CHANGED/)
  } finally { await f.session.stop() }
})
test('stop while remote context creation is pending closes the new owned context and disconnects', async () => {
  const f = fixture()
  let deliver!: (context: BrowserContext) => void
  f.browser.newContext = async () => await new Promise(resolve => { deliver = resolve }) as unknown as typeof f.context
  const opening = f.session.getContext()
  await Promise.resolve()
  const stopping = f.session.stop()
  deliver(f.context as unknown as BrowserContext)
  await assert.rejects(opening, /BROWSER_STOPPED/)
  await stopping
  assert.equal(f.counts().closed, 1)
  assert.equal(f.counts().disconnected, 1)
  assert.throws(() => f.session.claim(authority), /BROWSER_STOPPED/)
})
