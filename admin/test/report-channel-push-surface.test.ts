import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

// The conversation the person is looking at is reported to the server so a
// push for it stays quiet. The channel list refetches whenever a message
// arrives, which hands this hook a new record for the *same* channel at the
// very moment the agent's reply is being pushed. That refresh must not read as
// "left the conversation": a `null` report, however brief, is what the delivery
// worker sees if it checks presence in that gap.

const CHANNEL_ID = '11111111-1111-4111-8111-111111111111'
const THREAD_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_THREAD_ID = '33333333-3333-4333-8333-333333333333'
const ROOT_ID = '44444444-4444-4444-8444-444444444444'
const ROUTE = { pathname: `/channels/${CHANNEL_ID}`, search: '' }

const withDom = async (run: (dom: JSDOM) => Promise<void>): Promise<void> => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const values = {
    CustomEvent: dom.window.CustomEvent,
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  try {
    await run(dom)
  } finally {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

type Props = {
  channelId: string
  // Any field that changes between refetches; the hook must not care.
  lastMessageAt: string
  rootMessageId: string | null
  tab: string
  threadId: string
}

const mount = async (dom: JSDOM, initial: Props) => {
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { useReportChannelPushSurface } = await import('../src/components/features/channels/workspace/useReportChannelPushSurface')
  const { PUSH_SURFACE_CHANGE_EVENT } = await import('../src/lib/push-surface')

  const reports: Array<{ rootMessageId: string | null; threadId: string } | null> = []
  window.addEventListener(PUSH_SURFACE_CHANGE_EVENT, (event) => {
    const surface = (event as CustomEvent<{ surface: { rootMessageId: string | null; threadId: string } | null }>)
      .detail.surface
    reports.push(surface ? { rootMessageId: surface.rootMessageId, threadId: surface.threadId } : null)
  })

  const Probe = (props: Props) => {
    useReportChannelPushSurface({
      // A fresh object each render, as `channels.find(...)` returns after a refetch.
      activeChannel: { id: props.channelId, lastMessageAt: props.lastMessageAt } as never,
      activeThreadId: props.threadId,
      location: { ...ROUTE, hash: '', key: 'k', state: null },
      openRootMessageId: props.rootMessageId,
      visibleActiveTab: props.tab,
    })
    return null
  }
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => root.render(h(Probe, initial)))

  return {
    reports,
    render: (props: Props) => act(async () => root.render(h(Probe, props))),
    unmount: () => act(async () => root.unmount()),
  }
}

const FEED: Props = {
  channelId: CHANNEL_ID,
  lastMessageAt: '2026-09-29T10:00:00.000Z',
  rootMessageId: null,
  tab: 'messages',
  threadId: THREAD_ID,
}

test('a refreshed channel record is not a departure', async () => {
  await withDom(async (dom) => {
    const page = await mount(dom, FEED)
    assert.deepEqual(page.reports, [{ rootMessageId: null, threadId: THREAD_ID }])

    // The agent's reply arrives: the channel list refetches and the record is new.
    await page.render({ ...FEED, lastMessageAt: '2026-09-29T10:00:05.000Z' })
    await page.render({ ...FEED, lastMessageAt: '2026-09-29T10:00:09.000Z' })

    assert.deepEqual(
      page.reports,
      [{ rootMessageId: null, threadId: THREAD_ID }],
      'no null report between two views of the same conversation',
    )
    await page.unmount()
  })
})

test('leaving the conversation is still reported', async () => {
  await withDom(async (dom) => {
    const page = await mount(dom, FEED)

    await page.render({ ...FEED, threadId: OTHER_THREAD_ID })
    await page.render({ ...FEED, threadId: OTHER_THREAD_ID, tab: 'files' })
    await page.unmount()

    assert.deepEqual(page.reports, [
      { rootMessageId: null, threadId: THREAD_ID },
      null,
      { rootMessageId: null, threadId: OTHER_THREAD_ID },
      null,
      null,
    ])
  })
})

test('opening a reply thread reports the thread, and closing it reports the feed again', async () => {
  await withDom(async (dom) => {
    const page = await mount(dom, FEED)

    await page.render({ ...FEED, rootMessageId: ROOT_ID })
    await page.render(FEED)
    await page.unmount()

    assert.deepEqual(page.reports.filter((report) => report !== null), [
      { rootMessageId: null, threadId: THREAD_ID },
      { rootMessageId: ROOT_ID, threadId: THREAD_ID },
      { rootMessageId: null, threadId: THREAD_ID },
    ])
    assert.equal(page.reports.at(-1), null, 'unmounting the page reports that nothing is on screen')
  })
})

test('a design watched with its chat put away has the designer\'s answer in view', async () => {
  await withDom(async (dom) => {
    const { act, createElement: h } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { MemoryRouter } = await import('react-router-dom')
    const { useReportDesignChat } = await import('../src/components/features/knowledge/html/useReportDesignChat')
    const { getLatestPushSurfaceReport } = await import('../src/lib/push-surface')
    const Studio = ({ watched }: { watched: boolean }) => {
      useReportDesignChat({ channelId: CHANNEL_ID, threadId: THREAD_ID }, watched)
      return null
    }
    const root = createRoot(dom.window.document.body.appendChild(dom.window.document.createElement('div')))
    const show = (watched: boolean) => act(async () =>
      root.render(h(MemoryRouter, { initialEntries: ['/knowledge-base/spaces/a/items/b'] }, h(Studio, { watched }))))

    await show(true)
    const report = getLatestPushSurfaceReport()
    assert.equal(report?.pathname, '/knowledge-base/spaces/a/items/b')
    assert.deepEqual(report?.surface, { channelId: CHANNEL_ID, kind: 'channel', rootMessageId: null, threadId: THREAD_ID })
    await show(false)
    assert.equal(getLatestPushSurfaceReport()?.surface, null, 'an answer nobody has in view rings again')
    await act(async () => root.unmount())
  })
})
