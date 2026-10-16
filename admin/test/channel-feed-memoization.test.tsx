import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { useFeedItems } from '../src/components/features/channels/useFeedItems'
import type { FeedItem } from '../src/components/features/channels/channel-feed'
import type { ThreadMessageRecord } from '../src/lib/api-client'

test('100 composer edits keep 20 pages of feed items; messages, language and a new day replace them', async () => {
  await initializeLocalization()
  await i18n.changeLanguage('en-GB')
  const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'http://localhost:5975' })
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(globals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  const RealDate = Date
  let now = new RealDate('2026-10-16T12:00:00').getTime()
  class TestDate extends RealDate {
    constructor(value?: string | number | Date) {
      super(value === undefined ? now : value instanceof RealDate ? value.getTime() : value)
    }
    static now() { return now }
  }
  globalThis.Date = TestDate as DateConstructor
  const rows = Array.from({ length: 20 * 50 }, (_, index) => ({
    id: `message-${index}`, content: `Message ${index}`, createdAt: '2026-10-16T10:00:00', role: 'user', attachmentCount: 0,
  })) as ThreadMessageRecord[]
  const seen: FeedItem[][] = []
  const Probe = ({ messages, composer }: { messages: ThreadMessageRecord[]; composer: number }) => {
    const items = useFeedItems(messages)
    seen.push(items)
    return h('div', null, composer, items.filter((item) => item.kind === 'date').map((item) => item.label).join(','))
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => { root.render(h(Probe, { messages: rows, composer: 0 })) })
    const first = seen.at(-1)
    for (let composer = 1; composer <= 100; composer += 1) {
      await act(async () => { root.render(h(Probe, { messages: rows, composer })) })
      assert.equal(seen.at(-1), first)
    }
    const edited = rows.map((row, index) => index === 5 ? { ...row, content: 'Edited message' } : row)
    await act(async () => { root.render(h(Probe, { messages: edited, composer: 100 })) })
    assert.notEqual(seen.at(-1), first)
    assert.ok(seen.at(-1)?.some((item) => item.kind === 'message' && item.message.content === 'Edited message'))
    await act(async () => { await i18n.changeLanguage('cs') })
    assert.ok(dom.window.document.body.textContent?.includes('Dnes'))
    const beforeDay = seen.at(-1)
    now = new RealDate('2026-10-17T12:00:00').getTime()
    await act(async () => { dom.window.dispatchEvent(new dom.window.Event('focus')) })
    assert.notEqual(seen.at(-1), beforeDay)
    assert.ok(dom.window.document.body.textContent?.includes('Včera'))
  } finally {
    await act(async () => { root.unmount() })
    globalThis.Date = RealDate
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
    dom.window.close()
    await i18n.changeLanguage('en-GB')
  }
})
