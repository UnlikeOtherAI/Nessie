import assert from 'node:assert/strict'
import { test } from 'node:test'

import { actInBrowser, observeBrowser, renderObservation } from '../src/browser-actions.js'
import { createBrowserbaseClient } from '../src/browserbase-client.js'
import { __testing as secureEntry } from '../src/secure-entry.js'
import type { BrowserPageClient } from '../src/target-page.js'

type Call = { method: string; params: Record<string, unknown> }

/** Nothing entered in this browser: the scrub every observation takes, unchanged text out. */
const NO_ENTRIES = { scrub: (text: string) => text }

const fakeCdp = (
  responses: Record<string, Record<string, unknown>> = {},
  passwordFields: readonly number[] = [],
): { cdp: BrowserPageClient; calls: Call[]; asked: number[] } => {
  const calls: Call[] = []
  const asked: number[] = []
  const cdp: BrowserPageClient = {
    call: async (method, params = {}) => {
      calls.push({ method, params })
      return responses[method] ?? {}
    },
    isPasswordField: async (backendNodeId) => {
      asked.push(backendNodeId)
      return passwordFields.includes(backendNodeId)
    },
  }
  return { cdp, calls, asked }
}

const axNode = (id: number, role: string, name: string, value?: string) => ({
  nodeId: String(id),
  backendDOMNodeId: id,
  role: { value: role },
  name: { value: name, sources: [{ type: 'attribute', value: { value: name } }] },
  ...(value === undefined ? {} : { value: { value } }),
})

test('observe maps the accessibility tree to node ids the model can act on', async () => {
  const { cdp } = fakeCdp({
    'Accessibility.getFullAXTree': {
      nodes: [
        axNode(11, 'button', 'Sign in'),
        axNode(12, 'textbox', 'Email', 'a@b.c'),
      ],
    },
    'Page.getNavigationHistory': {
      currentIndex: 0,
      entries: [{ url: 'https://example.com/login', title: 'Login' }],
    },
  })

  const observation = await observeBrowser(cdp, NO_ENTRIES)

  assert.equal(observation.url, 'https://example.com/login')
  assert.equal(observation.title, 'Login')
  assert.deepEqual(observation.nodes, [
    { nodeId: 11, role: 'button', name: 'Sign in', value: '' },
    { nodeId: 12, role: 'textbox', name: 'Email', value: 'a@b.c' },
  ])
  assert.equal(observation.truncated, false)
  assert.equal(observation.screenshotBase64, undefined)
})

test('observe caps the tree so one page cannot flood the context window', async () => {
  const nodes = Array.from({ length: 250 }, (_, index) => axNode(index + 1, 'link', `L${index}`))
  const { cdp } = fakeCdp({ 'Accessibility.getFullAXTree': { nodes } })

  const observation = await observeBrowser(cdp, NO_ENTRIES)

  assert.equal(observation.nodes.length, 200)
  assert.equal(observation.truncated, true)
  assert.match(renderObservation(observation), /more elements omitted/)
})

test('observe drops nodes with nothing readable rather than spending tokens on them', async () => {
  const { cdp } = fakeCdp({
    'Accessibility.getFullAXTree': {
      nodes: [axNode(1, '', ''), axNode(2, 'heading', 'Welcome')],
    },
  })

  const observation = await observeBrowser(cdp, NO_ENTRIES)

  assert.deepEqual(observation.nodes.map((node) => node.nodeId), [2])
})

test('observe includes a screenshot only when asked', async () => {
  const { cdp, calls } = fakeCdp({
    'Accessibility.getFullAXTree': { nodes: [] },
    'Page.captureScreenshot': { data: 'AAAA' },
  })

  const withShot = await observeBrowser(cdp, { ...NO_ENTRIES, includeScreenshot: true })
  assert.equal(withShot.screenshotBase64, 'AAAA')
  assert.ok(calls.some((call) => call.method === 'Page.captureScreenshot'))
})

// Secure entry: Chrome's own report for a password field is not trusted, and
// only nodes that carry a value are asked about, all at once.
test('observe withholds a password field’s value whatever the accessibility tree reports', async () => {
  const { cdp, asked } = fakeCdp({
    'Accessibility.getFullAXTree': {
      nodes: [
        axNode(21, 'textbox', 'Username', 'pat'),
        axNode(22, 'textbox', 'Password', 'hunter22-in-the-clear'),
        axNode(23, 'button', 'Sign in'),
      ],
    },
  }, [22])

  const observation = await observeBrowser(cdp, NO_ENTRIES)

  assert.deepEqual(observation.nodes, [
    { nodeId: 21, role: 'textbox', name: 'Username', value: 'pat' },
    { nodeId: 22, role: 'textbox', name: 'Password', value: '' },
    { nodeId: 23, role: 'button', name: 'Sign in', value: '' },
  ])
  assert.deepEqual(asked.sort(), [21, 22], 'the button carries no value and is not asked about')
  assert.equal(renderObservation(observation).includes('hunter22'), false)
})

test('observe scrubs names and values before the byte bound, so no prefix of an entry survives', async () => {
  const canary = 'Canary-0f4c2a5e-77d1-4f0e-9a2e-3d5b1c9e8f00'
  // A mirroring page: the value lands right where the 256-byte bound would cut it.
  const name = `${'You typed: '.padEnd(240, '.')}${canary}`
  const { cdp } = fakeCdp({
    'Accessibility.getFullAXTree': { nodes: [axNode(31, 'StaticText', name, canary)] },
  })

  const observation = await observeBrowser(cdp, { scrub: secureEntry.scrubberFor([canary]) })
  const rendered = renderObservation(observation)

  assert.equal(rendered.includes('Canary-0f4c'), false, rendered)
  assert.match(observation.nodes[0]?.name ?? '', /\[secure entry\]$/u)
  assert.equal(observation.nodes[0]?.value, '[secure entry]')
})

test('click scrolls the node into view, then presses and releases at its centre', async () => {
  const { cdp, calls } = fakeCdp({
    'DOM.getBoxModel': { model: { content: [10, 20, 30, 20, 30, 40, 10, 40] } },
  })

  const result = await actInBrowser(cdp, { action: 'click', nodeId: 42 })

  assert.equal(result.status, 'acted')
  assert.deepEqual(calls.map((call) => call.method), [
    'DOM.scrollIntoViewIfNeeded',
    'DOM.getBoxModel',
    'Input.dispatchMouseEvent',
    'Input.dispatchMouseEvent',
  ])
  assert.deepEqual(calls[0]?.params, { backendNodeId: 42 })
  // Centre of the quad, matching the executor's own nodeCenter arithmetic.
  assert.equal(calls[2]?.params.x, 20)
  assert.equal(calls[2]?.params.y, 30)
  assert.equal(calls[2]?.params.type, 'mousePressed')
  assert.equal(calls[3]?.params.type, 'mouseReleased')
})

test('click refuses an element with no layout box instead of clicking nowhere', async () => {
  const { cdp } = fakeCdp({ 'DOM.getBoxModel': { model: { content: [] } } })

  await assert.rejects(
    actInBrowser(cdp, { action: 'click', nodeId: 7 }),
    /no layout box/,
  )
})

test('type focuses the node before inserting text', async () => {
  const { cdp, calls } = fakeCdp()

  await actInBrowser(cdp, { action: 'type', nodeId: 3, text: 'hello' })

  assert.deepEqual(calls.map((call) => call.method), ['DOM.focus', 'Input.insertText'])
  assert.deepEqual(calls[0]?.params, { backendNodeId: 3 })
  assert.deepEqual(calls[1]?.params, { text: 'hello' })
})

test('press sends Enter down with its text, so a form submits and a line breaks', async () => {
  const { cdp, calls } = fakeCdp()

  await actInBrowser(cdp, { action: 'press', key: 'Enter' })

  assert.deepEqual(calls.map((call) => call.params), [
    { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  ])
})

test('press sends Space down with its text', async () => {
  const { cdp, calls } = fakeCdp()

  await actInBrowser(cdp, { action: 'press', key: 'Space' })

  assert.deepEqual(calls[0]?.params, {
    type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ',
  })
})

test('press sends a key that types nothing as a raw key down', async () => {
  const { cdp, calls } = fakeCdp()

  await actInBrowser(cdp, { action: 'press', key: 'Tab' })

  assert.deepEqual(calls.map((call) => call.params), [
    { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
    { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  ])
})

test('navigate reports the settled URL', async () => {
  const { cdp, calls } = fakeCdp()

  const result = await actInBrowser(cdp, { action: 'navigate', url: 'https://example.com/' })

  assert.equal(result.settledUrl, 'https://example.com/')
  assert.deepEqual(calls[0], {
    method: 'Page.navigate',
    params: { url: 'https://example.com/' },
  })
})

test('scroll without a node uses the viewport centre', async () => {
  const { cdp, calls } = fakeCdp({
    'Page.getLayoutMetrics': { cssLayoutViewport: { clientWidth: 800, clientHeight: 600 } },
  })

  await actInBrowser(cdp, { action: 'scroll', deltaY: 300 })

  const wheel = calls.find((call) => call.method === 'Input.dispatchMouseEvent')
  assert.deepEqual(wheel?.params, {
    type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: 300,
  })
  assert.ok(!calls.some((call) => call.method === 'DOM.scrollIntoViewIfNeeded'))
})

/**
 * These flags are the whole reason a login handoff is safe to run inside
 * somebody's Browserbase account. If a refactor drops one, the failure is
 * silent and invisible in the product, so it is asserted here.
 */
test('every session is created with recording, logging and captcha solving OFF', async () => {
  const bodies: Array<Record<string, unknown>> = []
  const client = createBrowserbaseClient(
    { apiKey: 'bb-key', projectId: 'proj-1' },
    {
      fetchImpl: (async (_url: string, init?: { body?: string }) => {
        bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
        return new Response(
          JSON.stringify({ id: 'sess-1', connectUrl: 'wss://connect.browserbase.com/x' }),
          { status: 200 },
        )
      }) as never,
    },
  )

  await client.createSession({ timeoutSeconds: 600 })

  const settings = bodies[0]?.browserSettings as Record<string, unknown>
  assert.equal(settings.recordSession, false, 'recording must be off — logins are typed here')
  assert.equal(settings.logSession, false, 'network logs would carry request data')
  assert.equal(settings.solveCaptchas, false, 'our policy is that a human solves challenges')
  assert.equal(bodies[0]?.timeout, 600, 'the platform must stop the session too')
})

test('a rejected API key is a distinct, non-retryable failure', async () => {
  const client = createBrowserbaseClient(
    { apiKey: 'bad', projectId: 'proj-1' },
    { fetchImpl: (async () => new Response('nope', { status: 401 })) as never },
  )

  await assert.rejects(
    client.createSession({ timeoutSeconds: 60 }),
    (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_AUTH_FAILED',
  )
})

test('a 429 is capacity, not an outage', async () => {
  const client = createBrowserbaseClient(
    { apiKey: 'k', projectId: 'p' },
    { fetchImpl: (async () => new Response('slow down', { status: 429 })) as never },
  )

  await assert.rejects(
    client.createSession({ timeoutSeconds: 60 }),
    (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_CAPACITY',
  )
})

test('a connect URL pointing away from Browserbase is refused', async () => {
  const client = createBrowserbaseClient(
    { apiKey: 'k', projectId: 'p' },
    {
      fetchImpl: (async () => new Response(
        JSON.stringify({ id: 'sess-1', connectUrl: 'wss://attacker.example.com/x' }),
        { status: 200 },
      )) as never,
    },
  )

  await assert.rejects(
    client.createSession({ timeoutSeconds: 60 }),
    (error: Error & { code?: string }) => error.code === 'CLOUD_BROWSER_UNTRUSTED_ENDPOINT',
  )
})

/**
 * Browserbase resolves the project from the API key
 * (https://docs.browserbase.com/reference/api/create-a-session: "Optional — if
 * not provided, the project will be inferred from the API key"), so Nessie
 * stopped asking for one. The field must then be *absent* from the body: sent
 * as `null` or `"undefined"` it names a project that does not exist, and the
 * failure would look like a bad key rather than a bad body. Installs that
 * connected before this keep theirs, and their sessions and contexts stay
 * where their logins already live.
 */
test('no project id means no projectId field on the wire — never a null one', async () => {
  const bodies: Array<Record<string, unknown>> = []
  const collect = (async (_url: string, init?: { body?: string; method?: string }) => {
    if (init?.method === 'GET') {
      return new Response(JSON.stringify({ status: 'COMPLETED' }), { status: 200 })
    }
    bodies.push(JSON.parse(init?.body ?? '{}') as Record<string, unknown>)
    return new Response(
      JSON.stringify({ id: 'sess-1', connectUrl: 'wss://connect.browserbase.com/x' }),
      { status: 200 },
    )
  }) as never

  for (const credentials of [
    { apiKey: 'bb-key' },
    { apiKey: 'bb-key', projectId: null },
    { apiKey: 'bb-key', projectId: '' },
  ]) {
    bodies.length = 0
    const client = createBrowserbaseClient(credentials, { fetchImpl: collect })
    await client.createSession({ timeoutSeconds: 60 })
    await client.endSession('sess-1')
    await client.createContext()
    for (const body of bodies) {
      assert.ok(
        !Object.hasOwn(body, 'projectId'),
        `projectId must be absent, got ${JSON.stringify(body.projectId)}`,
      )
    }
  }

  // A stored project id is still sent where it scopes the thing being made —
  // a session and a profile. Release takes `{status}` alone, documented and
  // asserted here so nobody puts the field back.
  bodies.length = 0
  const pinned = createBrowserbaseClient({ apiKey: 'bb-key', projectId: 'proj-1' }, { fetchImpl: collect })
  await pinned.createSession({ timeoutSeconds: 60 })
  await pinned.createContext()
  assert.equal(bodies.length, 2)
  for (const body of bodies) assert.equal(body.projectId, 'proj-1')

  bodies.length = 0
  await pinned.endSession('sess-1')
  assert.deepEqual(bodies, [{ status: 'REQUEST_RELEASE' }])
})

test('safe derived snapshot labels pass secure-entry scrubbing before their byte bound', async () => {
  const canary = 'registered-secret'.repeat(30)
  const publicText = `Prefix ${canary} Tail`
  const { cdp } = fakeCdp({ 'Accessibility.getFullAXTree': { nodes: [
    { nodeId: 'wrapper', backendDOMNodeId: 40, role: { value: 'generic' } },
    { nodeId: 'label', parentId: 'wrapper', backendDOMNodeId: 42, role: { value: 'StaticText' }, name: { value: publicText } },
    { nodeId: 'editor', parentId: 'wrapper', backendDOMNodeId: 41, role: { value: 'textbox' } },
    { nodeId: 'button', backendDOMNodeId: 43, role: { value: 'button' }, name: { value: publicText, sources: [
      { type: 'relatedElement', value: { value: publicText }, attributeValue: { relatedNodes: [{ backendDOMNodeId: 40 }] } },
    ] } },
  ] } })
  const observation = await observeBrowser(cdp, { scrub: (text) => text.split(canary).join('[secure entry]') })
  assert.equal(observation.nodes.find((node) => node.nodeId === 43)?.snapshotName, 'Prefix [secure entry] Tail')
  assert.ok(!JSON.stringify(observation).includes('registered-secret'))
})
