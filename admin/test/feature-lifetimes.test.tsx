import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { OutreachBatch, OutreachBatchUpdate } from '@nessie/schemas'
import { seedBatches } from '../e2e/outreach/mock-data'
import { useBatchDraft, messagePatch } from '../src/components/features/comms/outreach/useBatchDraft'
import { useBrowserCanvas } from '../src/components/features/browser-cloud/useBrowserCanvas'
import { BrowserCanvasSurface } from '../src/components/features/browser-cloud/BrowserCanvasSurface'
import { BrowserNavigationControls } from '../src/components/features/browser-cloud/BrowserNavigationControls'
import { HtmlFileViewer } from '../src/components/features/knowledge/HtmlFileViewer'
import type { KnowledgePageRecord } from '../src/facades/knowledge/hooks'
import { useTelephoneProfile, CodeSendAfterSaveError } from '../src/facades/voice/telephone-profile'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const harness = (api: ApiClient) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://app.example', pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'https://api.example', userId: 'person', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity },
  } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  return {
    dom,
    draw: (child: React.ReactNode, token = 'first') => act(async () => root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(AuthSessionContext.Provider, {
        value: { token } as AuthSessionContextValue,
      }, child))))),
    close: async () => {
      await act(async () => root.unmount()); client.clear(); retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('Outreach adopts clean refreshes but sends dirty edits against the acknowledged revision', async () => {
  let stored = { ...seedBatches()[0]!, channel: 'email' as const }
  const patches: OutreachBatchUpdate[] = []
  let release: (() => void) | undefined
  let hold = false
  const api = { patch: async (_path: string, patch: OutreachBatchUpdate) => {
    patches.push(patch)
    if (hold) await new Promise<void>(resolve => { release = resolve })
    const { expectedRevision, ...changes } = patch
    assert.equal(expectedRevision, stored.revision)
    stored = { ...stored, ...changes, revision: stored.revision + 1 }
    return stored
  } } as unknown as ApiClient
  const env = harness(api)
  let draft: ReturnType<typeof useBatchDraft>
  const Capture = ({ batch }: { batch: OutreachBatch }) => { draft = useBatchDraft(batch); return null }
  try {
    await env.draw(h(Capture, { batch: stored }))
    stored = { ...stored, body: 'Neue Worte vom Kollegen', revision: 2 }
    await env.draw(h(Capture, { batch: stored }))
    assert.equal(draft!.dirty, false)
    assert.equal(draft!.draft.message.body, stored.body)
    hold = true
    await act(async () => {
      const message = { ...draft!.draft.message, subject: 'A new subject' }
      draft!.change({ message }, messagePatch(message, true))
    })
    await env.draw(h(Capture, { batch: { ...stored, body: 'A later remote body', revision: 9 } }))
    assert.equal(draft!.draft.message.body, 'Neue Worte vom Kollegen')
    assert.equal(patches[0]!.expectedRevision, 2)
    assert.equal(patches[0]!.body, 'Neue Worte vom Kollegen')
    await act(async () => { release!() })
    assert.equal(draft!.draft.message.body, 'A later remote body', 'clean after acknowledgement adopts newer content')
    hold = false
    // A debounced edit must keep its base even before the write has started.
    stored = { ...stored, revision: 9, body: 'A later remote body' }
    await act(async () => draft!.change({ name: 'My name' }, { name: 'My name' }, true))
    await env.draw(h(Capture, { batch: { ...stored, revision: 10, body: 'Other text' } }))
    await act(async () => draft!.autosave.flush())
    assert.equal(patches[1]!.expectedRevision, 9)
  } finally { await env.close() }
})

test('canvas retires A before B renders, clears inactive and denied frames, and fences input', async (t) => {
  const sockets: Socket[] = []
  class Socket extends EventTarget {
    static OPEN = 1
    readyState = 1
    sent: string[] = []
    constructor(readonly url: string) { super(); sockets.push(this) }
    close() { this.readyState = 3 }
    send(value: string) { this.sent.push(value) }
    frame(name: string) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ type: 'frame', imageDataUrl: name,
        pageUrl: 'https://' + name, tabs: [{ id: name, title: name, url: name }], viewport: { width: 800, height: 600 } }) }))
    }
  }
  const originalSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')!
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: Socket })
  t.after(() => Object.defineProperty(globalThis, 'WebSocket', originalSocket))
  const env = harness({ get: async () => ({ imageDataUrl: null }) } as unknown as ApiClient)
  let canvas: ReturnType<typeof useBrowserCanvas>
  const Capture = ({ id, live = true }: { id: string; live?: boolean }) => {
    canvas = useBrowserCanvas(id, { live }); return h('output', null, canvas.picture)
  }
  try {
    await env.draw(h(Capture, { id: 'A' }))
    await act(async () => sockets[0]!.frame('A'))
    assert.equal(canvas!.connected, true)
    await env.draw(h(Capture, { id: 'B' }))
    assert.equal(canvas!.picture, null)
    assert.deepEqual(canvas!.tabs, [])
    assert.equal(canvas!.connected, false)
    await act(async () => sockets[0]!.frame('late A'))
    assert.equal(canvas!.picture, null)
    await act(async () => sockets[1]!.frame('B'))
    await env.draw(h(Capture, { id: 'B', live: false }))
    assert.equal(canvas!.picture, null)
    assert.equal(canvas!.viewport, null)
    await env.draw(h(Capture, { id: 'B' }), 'rotated')
    assert.equal(canvas!.connected, false)
    await act(async () => sockets[2]!.frame('new B'))
    await act(async () => {
      const closed = new Event('close'); Object.defineProperty(closed, 'code', { value: 4003 })
      sockets[2]!.dispatchEvent(closed)
    })
    assert.equal(canvas!.picture, null)
    await act(async () => canvas!.send({ type: 'key', key: 'Enter' }))
    assert.deepEqual(sockets[2]!.sent, [])
  } finally { await env.close() }
})

test('every supported remote special key has a clickable control on the existing dispatch path', async () => {
  const env = harness({} as ApiClient)
  const sent: unknown[] = []
  try {
    await env.draw(h(BrowserCanvasSurface, { canDrive: true, label: 'Browser', picture: 'data:image/png;base64,',
      viewport: { width: 800, height: 600 }, send: input => sent.push(input) }))
    const buttons = [...env.dom.window.document.querySelectorAll('details button')]
    assert.equal(buttons.length, 15)
    for (const button of buttons) await act(async () => (button as HTMLElement).click())
    assert.deepEqual(sent, ['Space', 'Alt', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'Backspace',
      'Delete', 'End', 'Enter', 'Escape', 'Home', 'PageDown', 'PageUp', 'Tab'].map(key => ({ type: 'key', key })))
    await env.draw(h(BrowserCanvasSurface, { canDrive: false, label: 'Browser', picture: 'data:image/png;base64,',
      viewport: null, send: input => sent.push(input) }))
    assert.equal(env.dom.window.document.querySelectorAll('details button').length, 0)
  } finally { await env.close() }
})

test('HTML retains its frame, source head, asset mapping and base version across refreshes', async (t) => {
  const env = harness({} as ApiClient)
  const parser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser')
  Object.defineProperty(globalThis, 'DOMParser', { configurable: true, value: env.dom.window.DOMParser })
  const released: string[] = []
  t.mock.method(URL, 'createObjectURL', () => 'blob:asset')
  t.mock.method(URL, 'revokeObjectURL', url => released.push(url))
  const original = '<html><head><title>Original head</title></head><body><p>Original</p><img src="photo.png"></body></html>'
  t.mock.method(globalThis, 'fetch', async (input: unknown) => new Response(String(input).includes('/photo/')
    ? 'image bytes' : original))
  const page = { id: 'html', title: 'report.html', kind: 'file', parentPageId: null,
    latestVersion: { id: 'v1', attachmentId: 'html-bytes' } } as KnowledgePageRecord
  const photo = { id: 'photo', title: 'photo.png', kind: 'file', parentPageId: null,
    latestVersion: { id: 'photo-v1', attachmentId: 'photo-bytes' } } as KnowledgePageRecord
  const saves: Array<{ html: string; version: string }> = []
  const draw = (version: string, token: string) => env.draw(h(HtmlFileViewer, {
    page: { ...page, latestVersion: { ...page.latestVersion!, id: version } }, pages: [{ ...photo }, { ...page }],
    canWrite: true, token, previewOpen: false, onClosePreview: () => undefined,
    downloadPath: '/html/' + version,
    onSave: async (html, base) => { saves.push({ html, version: base }); throw new Error('conflict') },
  }))
  const click = async (label: string) => act(async () => {
    const button = [...env.dom.window.document.querySelectorAll('button')].find(node => node.textContent === label)
    assert.ok(button, label); button.click()
  })
  try {
    await draw('v1', 'first')
    const frame = env.dom.window.document.querySelector('iframe')!
    assert.ok(frame)
    // jsdom does not load srcdoc; install its prepared body in the same document.
    frame.contentDocument!.body.innerHTML = new env.dom.window.DOMParser().parseFromString(frame.srcdoc, 'text/html').body.innerHTML
    await click('Edit HTML')
    frame.contentDocument!.querySelector('p')!.textContent = 'Words kept'
    await draw('v2', 'rotated')
    assert.equal(env.dom.window.document.querySelector('iframe'), frame)
    assert.equal(frame.contentDocument!.body.contentEditable, 'true')
    assert.deepEqual(released, [])
    await click('Save version')
    assert.equal(saves[0]!.version, 'v1')
    assert.match(saves[0]!.html, /Original head/)
    assert.match(saves[0]!.html, /Words kept/)
    assert.match(saves[0]!.html, /src="photo.png"/)
    assert.doesNotMatch(saves[0]!.html, /blob:asset/)
    assert.equal(env.dom.window.document.querySelector('iframe'), frame, 'conflict retains the draft')
    await act(async () => retireTeamContent())
    assert.deepEqual(released, ['blob:asset'])
    assert.equal(env.dom.window.document.querySelector('iframe'), null)
  } finally {
    await env.close()
    if (parser) Object.defineProperty(globalThis, 'DOMParser', parser)
    else Reflect.deleteProperty(globalThis, 'DOMParser')
  }
})

test('telephone facade saves before sending, skips unavailable verification and reports send-after-save failure', async () => {
  let canVerify = false
  let failSend = false
  const calls: string[] = []
  const api = { get: async () => ({ phone: null, canVerify }),
    post: async (path: string) => {
      calls.push(path)
      if (path.endsWith('/start')) {
        if (failSend) throw new Error('sender unavailable')
        return { challengeId: '00000000-0000-4000-8000-000000000001', expiresAt: '2026-11-12T10:10:00.000Z' }
      }
      return { phone: null }
    },
  } as unknown as ApiClient
  const env = harness(api)
  let profile: ReturnType<typeof useTelephoneProfile>
  const Capture = () => { profile = useTelephoneProfile(true); return null }
  try {
    await env.draw(h(Capture))
    await act(async () => assert.equal(await profile!.save.mutateAsync('+447700900123'), null))
    assert.deepEqual(calls, ['/api/voice/telephone/profile'])
    canVerify = true
    await act(async () => { await profile!.save.mutateAsync('+447700900123') })
    assert.deepEqual(calls.slice(-2), ['/api/voice/telephone/profile', '/api/voice/telephone/profile/start'])
    failSend = true
    await act(async () => { await assert.rejects(profile!.save.mutateAsync('+447700900123'), CodeSendAfterSaveError) })
    assert.deepEqual(calls.slice(-2), ['/api/voice/telephone/profile', '/api/voice/telephone/profile/start'])
  } finally { await env.close() }
})

test('browser Go submits the existing address action and refuses invalid destinations', async () => {
  const env = harness({} as ApiClient)
  let navigations = 0
  const noop = () => undefined
  const draw = (address: string) => env.draw(h(BrowserNavigationControls, {
    address, canDrive: true, homePending: false, onAddressBlur: noop, onAddressChange: noop,
    onAddressFocus: noop, onBack: noop, onForward: noop, onHome: noop,
    onNavigate: () => { navigations += 1 }, onReload: noop, onSwitchTab: noop, onViewport: noop,
    presetId: null, tabs: [], viewport: null, viewportDisabled: false,
  }))
  try {
    await draw('https://example.test')
    await act(async () => (env.dom.window.document.querySelector('button[type="submit"]') as HTMLElement).click())
    assert.equal(navigations, 1)
    await draw('javascript:alert(1)')
    await act(async () => (env.dom.window.document.querySelector('button[type="submit"]') as HTMLElement).click())
    assert.equal(navigations, 1)
    assert.equal(env.dom.window.document.querySelector('#browser-address')?.getAttribute('aria-invalid'), 'true')
  } finally { await env.close() }
})
