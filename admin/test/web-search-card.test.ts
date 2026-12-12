import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, type ApiClient } from '@nessie/client-core'
import type { DashboardWidgetProjection, WebSearchCard, WebSearchResponsePayload } from '@nessie/schemas'
import { JSDOM } from 'jsdom'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import english from '../src/i18n/locales/en-GB/channels.json'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost/channels/channel-1',
})
const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { ApiClientProvider } = await import('@nessie/client-core')
const { WebSearchResultsCard } = await import(
  '../src/components/features/channels/WebSearchResultsCard.js'
)
const { ChartPeriodQuestion } = await import('../src/components/features/dashboards/ChartPeriodQuestion.js')
const { readWebSearchCard } = await import('@nessie/schemas')

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  navigator: dom.window.navigator,
  window: dom.window,
}

const postedCard: WebSearchCard = {
  schemaVersion: 1,
  provider: 'serper',
  query: 'loch ness sightings',
  page: 1,
  count: 2,
  answer: 'A long-standing local legend.',
  results: [
    {
      position: 1,
      title: 'Loch Ness webcam',
      url: 'https://example.com/webcam',
      snippet: 'Watch the loch.',
      source: 'example.com',
    },
    {
      position: 2,
      title: 'Sightings archive',
      url: 'https://example.org/archive',
      snippet: 'Every reported sighting.',
      source: 'example.org',
    },
  ],
  related: ['loch ness weather'],
  hasMore: true,
}

const deadline = Date.now() + 15 * 60 * 1000
const receipt = deadline + '.' + 'a'.repeat(43)
const secondPage: WebSearchResponsePayload = {
  ...postedCard,
  page: 2,
  answer: undefined,
  related: undefined,
  results: [
    {
      position: 1,
      title: 'Page two result',
      url: 'https://example.net/two',
      snippet: 'Deeper in the results.',
      source: 'example.net',
    },
    { position: 2, title: 'Another result', url: 'https://example.net/other', snippet: 'Other evidence. '.repeat(50) },
  ],
  hasMore: false,
  pageReceipts: { results: [receipt, deadline + '.' + 'b'.repeat(43)], navigation: [] },
}

const place = {
  messageId: '00000000-0000-4000-8000-000000000001',
  threadId: '00000000-0000-4000-8000-000000000002',
  rootMessageId: '00000000-0000-4000-8000-000000000003',
}
const i18n = createInstance()
await i18n.init({ lng: 'en-GB', resources: { 'en-GB': { channels: english } } })

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const withCard = async (
  post: ApiClient['post'],
  run: (container: HTMLElement) => Promise<void>,
  element: import('react').ReactElement = h(WebSearchResultsCard, { place, metadata: { webSearch: postedCard } }),
) => {
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const unavailable = async () => {
    throw new Error('Unexpected request')
  }
  const apiClient = {
    delete: unavailable,
    get: unavailable,
    patch: unavailable,
    post,
    put: unavailable,
  } as unknown as ApiClient
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(h(
        QueryClientProvider,
        { client: queryClient },
        h(
          ApiClientProvider,
          { client: apiClient },
          h(I18nextProvider, { i18n }, element),
        ),
      ))
    })
    await run(container as unknown as HTMLElement)
  } finally {
    await act(async () => root.unmount())
    container.remove()
    queryClient.clear()
    for (const [key, descriptor] of previousGlobals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('the posted page renders from the message, spending nothing to open a thread', async () => {
  const post: ApiClient['post'] = async () => {
    throw new Error('A card must not search to render the page it was posted with')
  }

  await withCard(post, async (container) => {
    const text = container.textContent ?? ''
    assert.match(text, /loch ness sightings/)
    assert.match(text, /A long-standing local legend\./)
    assert.match(text, /Loch Ness webcam/)
    assert.match(text, /example\.org/)
    assert.match(text, /loch ness weather/)
    assert.match(text, /Page 1/)

    const links = [...container.querySelectorAll('a')].map((anchor) => anchor.getAttribute('href'))
    assert.ok(links.includes('https://example.com/webcam'))
    // Every result link leaves the app, so it must not carry the referrer or
    // reach back into the opener.
    for (const anchor of container.querySelectorAll('a')) {
      assert.equal(anchor.getAttribute('target'), '_blank')
      assert.match(anchor.getAttribute('rel') ?? '', /noopener/)
    }
  })
})

test('Next fetches the following page under the reader’s own identity', async () => {
  const calls: Array<{ path: string; body: unknown }> = []
  const post: ApiClient['post'] = async <TData,>(path: string, body?: unknown): Promise<TData> => {
    calls.push({ path, body })
    return secondPage as TData
  }

  await withCard(post, async (container) => {
    const next = [...container.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '').includes('Next'),
    )
    assert.ok(next)
    await act(async () => {
      next.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      await settle()
    })
    // A second tick: the click starts the search, the render that shows it
    // lands when the promise settles.
    await act(async () => {
      await settle()
    })

    assert.deepEqual(calls, [{
      path: '/api/v1/integrations/web-search?response=envelope',
      body: { count: 2, page: 2, query: 'loch ness sightings',
        source: { threadId: place.threadId, messageId: place.messageId } },
    }])
    const text = container.textContent ?? ''
    assert.match(text, /Page 2/)
    assert.match(text, /Page two result/)
    // The last page offers no next: hasMore is the provider's answer, not a guess.
    const nextAgain = [...container.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '').includes('Next'),
    )
    assert.equal(nextAgain?.hasAttribute('disabled'), true)
  })
})

test('a link that is not http(s) takes the whole card out of the message', () => {
  assert.equal(
    readWebSearchCard({
      webSearch: {
        ...postedCard,
        results: [{ position: 1, title: 'Hostile', url: 'javascript:alert(1)' }],
      },
    }),
    null,
  )
})

test('a related query from a fetched page carries its navigation receipt and can recover to the posted card', async () => {
  const query = 'loch depth'
  const calls: unknown[] = []
  const post: ApiClient['post'] = async <TData,>(_path: string, body?: unknown): Promise<TData> => {
    calls.push(body)
    if (calls.length > 1) throw new Error('Evidence unavailable')
    return { ...secondPage, related: [query], pageReceipts: {
      results: secondPage.pageReceipts!.results, navigation: [{ query, page: 1, receipt }],
    } } as TData
  }
  await withCard(post, async container => {
    const click = async (label: string) => {
      const button = [...container.querySelectorAll('button')].find(item => item.textContent?.includes(label))
      assert.ok(button)
      await act(async () => { button.click(); await settle() })
      await act(settle)
    }
    await click('Next')
    await click(query)
    assert.deepEqual(calls[1], { query, page: 1, count: postedCard.count,
      source: { threadId: place.threadId, messageId: place.messageId, navigationReceipt: receipt } })
    assert.match(container.textContent!, /could not be loaded/)
    assert.equal(container.querySelector('form'), null)
    await click(postedCard.query)
    assert.match(container.textContent!, /Loch Ness webcam/)
    assert.equal(calls.length, 2)
  })
})

test('asking on page two sends the question, selected row and its receipt to the source thread', async () => {
  const calls: Array<{ path: string; body: unknown }> = []
  const post: ApiClient['post'] = async <TData,>(path: string, body?: unknown): Promise<TData> => {
    calls.push({ path, body })
    if (path === '/api/v1/integrations/web-search?response=envelope') return secondPage as TData
    return { message: { ...place, id: 'reply', role: 'user', content: 'Why this one?' } } as TData
  }
  const click = async (button: HTMLElement | undefined) => {
    assert.ok(button)
    await act(async () => { button.click(); await settle() })
    await act(settle)
  }
  await withCard(post, async container => {
    const buttons = () => [...container.querySelectorAll('button')]
    await click(buttons().find(button => button.getAttribute('aria-label')?.includes('Sightings archive')))
    assert.equal(calls.length, 0)
    await click(buttons().find(button => button.textContent?.includes('Next')))
    assert.equal(container.querySelector('form'), null)
    await click(buttons().find(button => button.getAttribute('aria-label')?.includes('Page two result')))
    await click(buttons().find(button => button.type === 'submit'))
    assert.equal(calls.length, 2)
    const { path, body } = calls[1]!
    assert.equal(path, '/api/v1/messaging/threads/' + place.threadId + '/messages')
    const { clientMessageId, ...sent } = body as Record<string, unknown>
    assert.ok(clientMessageId)
    assert.deepEqual(sent, {
      content: 'Why this one?', rootMessageId: place.rootMessageId,
      investigation: { kind: 'search', messageId: place.messageId, query: secondPage.query,
        page: 2, url: secondPage.results[0]!.url },
      pagedEvidence: { result: secondPage.results[0], receipt },
    })
    assert.ok(!JSON.stringify(body).includes('Other evidence'))
    assert.ok(Buffer.byteLength(JSON.stringify(body)) < Buffer.byteLength(JSON.stringify(secondPage)))
  })
})

test('an open question shows the refresh cost at expiry and a failed refresh waits for another click', async t => {
  t.mock.method(Date, 'now', () => deadline - 40)
  let searches = 0
  await withCard(async <TData,>(path: string) => {
    assert.equal(path, '/api/v1/integrations/web-search?response=envelope')
    if (++searches === 1) return secondPage as TData
    throw new Error('Provider unavailable')
  }, async container => {
    const click = async (button: HTMLElement | undefined) => {
      assert.ok(button)
      await act(async () => { button.click(); await settle() })
      await act(settle)
    }
    const buttons = () => [...container.querySelectorAll('button')]
    await click(buttons().find(button => button.textContent?.includes('Next')))
    await click(buttons().find(button => button.getAttribute('aria-label')?.includes(secondPage.results[0]!.title)))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 55)) })
    assert.match(container.textContent!, /another paid web search/)
    assert.equal(searches, 1)
    await click(buttons().find(button => button.textContent === 'Refresh search'))
    assert.match(container.textContent!, /Couldn’t refresh/)
    assert.equal(searches, 2)
  })
})

for (const outcome of ['confirmed', 'changed', 'gone'] as const) {
  test('expired page requires an explicit paid refresh and keeps the draft when the result is ' + outcome, async t => {
    let now = deadline - 60_000
    t.mock.method(Date, 'now', () => now)
    const refreshedReceipt = (deadline + 900_000) + '.' + 'c'.repeat(43)
    const sibling = secondPage.results[1]!
    const original = secondPage.results[0]!
    const revised = outcome === 'changed' ? { ...original, snippet: 'Revised excerpt', position: 2 } : original
    const movedSibling = { ...sibling, position: 1 }
    const results = outcome === 'confirmed' ? [original, sibling]
      : outcome === 'gone' ? [movedSibling] : [movedSibling, revised]
    const searches: unknown[] = []
    const sends: Record<string, unknown>[] = []
    await withCard(async <TData,>(path: string, body?: unknown) => {
      if (path === '/api/v1/integrations/web-search?response=envelope') {
        searches.push(body)
        return (searches.length === 1 ? secondPage : { ...secondPage, results, pageReceipts: {
          results: results.map(() => refreshedReceipt), navigation: [],
        } }) as TData
      }
      sends.push(body as Record<string, unknown>)
      // The server can reach the expiry deadline before the reader's clock.
      if (outcome === 'changed' && sends.length === 1) throw new ApiClientError('Expired', 'SEARCH_EVIDENCE_EXPIRED', 409)
      return { message: { ...place, id: 'reply', role: 'user', content: 'Explain the date' } } as TData
    }, async container => {
      const buttons = () => [...container.querySelectorAll('button')]
      const click = async (button: HTMLElement | undefined) => {
        assert.ok(button)
        await act(async () => { button.click(); await settle() })
        await act(settle)
      }
      await click(buttons().find(button => button.textContent?.includes('Next')))
      await click(buttons().find(button => button.getAttribute('aria-label')?.includes(original.title)))
      const input = container.querySelector('input')!
      // React's legacy JSDOM input path listens for keyup on the focused input.
      Object.assign(input, { attachEvent: () => {}, detachEvent: () => {} })
      await act(async () => {
        input.focus()
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, 'Explain the date')
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
        input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }))
      })
      if (outcome !== 'changed') now = deadline // Submit before the browser's expiry timer fires.
      await click(buttons().find(button => button.type === 'submit'))
      const refusedSends = outcome === 'changed' ? 1 : 0
      assert.equal(sends.length, refusedSends)
      assert.match(container.textContent!, /another paid web search/)
      assert.equal(searches.length, 1)
      now = deadline
      await click(buttons().find(button => button.textContent === 'Refresh search'))
      assert.deepEqual(searches[1], { query: secondPage.query, page: 2, count: secondPage.count,
        source: { threadId: place.threadId, messageId: place.messageId,
          refreshEvidence: { result: original, receipt } },
      })
      assert.equal(container.querySelector('input')!.value, 'Explain the date')
      assert.equal(sends.length, refusedSends)
      if (outcome === 'gone') {
        assert.match(container.textContent!, /“Page two result” is no longer on this page/)
        assert.equal(buttons().some(button => button.type === 'submit'), false)
        await click(buttons().find(button => button.getAttribute('aria-label')?.includes(sibling.title)))
        assert.equal(container.querySelector('input')!.value, 'Explain the date')
        assert.equal(sends.length, 0)
      } else {
        assert.match(container.textContent!, outcome === 'changed' ? /result has changed/ : /still on the page/)
        await click(buttons().find(button => button.textContent === 'Confirm and ask'))
        assert.equal(sends.length, refusedSends + 1)
        assert.equal(sends.at(-1)!.content, 'Explain the date')
        assert.deepEqual(sends.at(-1)!.pagedEvidence, { result: revised, receipt: refreshedReceipt })
      }
      assert.equal(searches.length, 2)
    })
  })
}

test('choosing a chart interval is local and sends its endpoints without chart rows', async () => {
  const projection = { state: 'fresh', definition: { kind: 'timeseries', binding: {
    x: 'day', series: [{ key: 'value', label: 'Sales' }],
  } }, dataset: { fetchedAt: '2026-11-22T00:00:00Z', rows: [
    { day: 'Monday', value: 23 }, { day: 'Tuesday', value: 25 }, { day: 'Wednesday', value: 18 },
  ] } } as unknown as DashboardWidgetProjection
  const embedId = '00000000-0000-4000-8000-000000000009'
  const calls: unknown[] = []
  await withCard(async <TData,>(_path: string, body?: unknown) => {
    calls.push(body)
    return { message: { ...place, id: 'reply', role: 'user', content: 'Why this one?' } } as TData
  }, async container => {
    const select = async (element: HTMLSelectElement, value: string) => {
      await act(async () => {
        element.value = JSON.stringify(value)
        element.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
      })
    }
    await select(container.querySelector('select')!, 'Monday')
    await select(container.querySelectorAll('select')[1]!, 'Tuesday')
    assert.deepEqual(calls, [])
    await act(async () => { container.querySelector('button')!.click(); await settle() })
    assert.equal(calls.length, 1)
    assert.deepEqual((calls[0] as Record<string, unknown>).investigation, {
      kind: 'chart', messageId: place.messageId, embedId, period: 'Monday', endPeriod: 'Tuesday',
      fetchedAt: projection.dataset!.fetchedAt,
    })
    assert.ok(!JSON.stringify(calls).includes('Wednesday'))
  }, h(ChartPeriodQuestion, { embedId, place, projection }))
})
