import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { BrowserFloatProvider } from '../../src/components/features/browser-cloud/pip/BrowserFloatProvider'
import { ChatBrowserPip } from '../../src/components/features/channels/tool-rail/ChatBrowserPip'
import { FloatingBrowser } from '../../src/components/features/browser-cloud/pip/FloatingBrowser'
import '../../src/styles.css'
import { fakeTabs, type FakeTab } from './fake-pages'

/**
 * The conversation's browser miniature and its popped-out window over a fake
 * browser: an in-page API answering the session routes and a canvas socket
 * streaming pictures of fake pages. Query switches:
 *
 * - `view`: `conversation` (default), `float` (one window, `w`×`h`, `frame`
 *   `pip`|`desktop`, `platform`) or `gallery` (the window at three sizes).
 * - `controller`: who holds the controls at first — `agent` (default), `you`,
 *   `someone` or `nobody`.
 * - `state`: `waiting` (no picture yet) or `ended` (the browser closes).
 */
const SESSION_ID = '9f8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f'
const USER_ID = 'fixture-user'
const params = new URLSearchParams(window.location.search)
const view = params.get('view') ?? 'conversation'
const state = params.get('state')

type Controller = 'agent' | 'you' | 'someone' | 'nobody'
const world = {
  activeTab: 0,
  controller: (params.get('controller') ?? 'agent') as Controller,
  ended: state === 'ended',
  inputs: [] as unknown[],
  tabs: [] as FakeTab[],
}
declare global {
  interface Window { __browserPip: typeof world }
}
window.__browserPip = world

const detail = () => ({
  agentId: 'agent-ada',
  agentName: 'Ada',
  canControl: world.controller !== 'nobody' || params.get('viewOnly') === null,
  controlLeaseActive: world.controller === 'you' || world.controller === 'someone',
  controlledByUserId: world.controller === 'you' ? USER_ID : world.controller === 'someone' ? 'someone-else' : null,
  endedAt: null,
  expiresAt: '2036-09-07T12:00:00.000Z',
  id: SESSION_ID,
  liveViewUrl: null,
  runId: world.controller === 'nobody' ? null : 'run-1',
  sessionKind: 'team',
  shared: false,
  startedAt: '2036-09-07T11:00:00.000Z',
  status: world.ended ? 'released' : 'active',
  tabs: [],
  viewerMode: world.controller === 'you' ? 'controller' : 'observer',
  viewport: { height: 800, width: 1280 },
})

const api = {
  delete: async (path: string) => {
    if (path.endsWith('/control')) world.controller = 'agent'
    return undefined
  },
  get: async (path: string) => {
    if (path.endsWith('/screenshot')) return { imageDataUrl: world.tabs[world.activeTab]?.picture ?? null }
    if (path === `/api/browser-sessions/${SESSION_ID}`) return detail()
    throw new Error(`The fixture does not answer ${path}`)
  },
  post: async (path: string) => {
    if (path.endsWith('/control')) {
      world.controller = 'you'
      return { controlling: true }
    }
    if (path.endsWith('/continue')) return { expiresAt: '2036-09-07T13:00:00.000Z' }
    return {}
  },
} as unknown as ApiClient

/** The canvas socket, streaming the active fake tab and taking its gestures. */
class FakeCanvasSocket extends EventTarget {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = 1
  private timer: number

  constructor(readonly url: string) {
    super()
    const frame = () => {
      if (state === 'waiting' || world.ended) return
      const tab = world.tabs[world.activeTab]
      if (!tab) return
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        imageDataUrl: tab.picture,
        pageUrl: tab.url,
        tabs: world.tabs.map(({ id, title, url }) => ({ id, title, url })),
        type: 'frame',
        viewport: { height: 800, width: 1280 },
      }) }))
    }
    window.setTimeout(frame, 0)
    this.timer = window.setInterval(frame, 450)
  }

  send(raw: string): void {
    const message = JSON.parse(raw) as { input?: { targetId?: string; type?: string } }
    world.inputs.push(message)
    if (message.input?.type === 'switch_tab') {
      world.activeTab = Math.max(0, world.tabs.findIndex((tab) => tab.id === message.input?.targetId))
    }
  }

  close(): void {
    window.clearInterval(this.timer)
    this.readyState = 3
  }
}
const NativeWebSocket = window.WebSocket
// The app compares `readyState` with `WebSocket.OPEN`, so the stand-in keeps
// the constants as well as the constructor.
window.WebSocket = Object.assign(function FixtureWebSocket(url: string | URL) {
  return String(url).includes('/canvas')
    ? new FakeCanvasSocket(String(url))
    : new NativeWebSocket(url)
}, { CLOSED: 3, CLOSING: 2, CONNECTING: 0, OPEN: 1 }) as unknown as typeof WebSocket

const session = {
  me: { context: { organizationId: 'fixture-org', teamId: 'fixture-team' }, user: { id: USER_ID } },
  token: 'fixture-token',
} as unknown as AuthSessionContextValue
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Conversation = () => {
  const [opened, setOpened] = useState<string | null>(null)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  return (
    <div className="flex h-screen bg-[color:var(--rail)] text-[color:var(--tx)]">
      <aside className="hidden w-60 flex-none flex-col gap-1 border-r border-[color:var(--sep)] p-3 text-sm md:flex">
        <strong className="px-2 pb-2">Acme</strong>
        {['Ada', 'Design review', 'Launch plan', 'Support'].map((name) => (
          <span className={`rounded-md px-2 py-1.5 ${name === 'Ada' ? 'bg-[color:var(--overlay)]' : ''}`} key={name}>{name}</span>
        ))}
      </aside>
      <main className="flex min-w-0 flex-1 flex-col bg-[color:var(--main)]">
        <header className="flex h-12 flex-none items-center border-b border-[color:var(--sep)] px-4 text-sm font-semibold">Ada</header>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6 text-sm">
            <p className="max-w-xl rounded-2xl bg-[color:var(--overlay)] px-4 py-3">Book me the cheapest flight to Lisbon on Friday, morning if possible.</p>
            <p className="max-w-xl">On it — I’m opening Skyline Air and comparing Friday morning departures from Prague.</p>
            <p className="max-w-xl">The 07:05 is €84 with a cabin bag. I’ve filled in the search; I’ll stop at payment for you.</p>
          </div>
          <div className="browser-pip-slot" ref={setSlot} />
          <ChatBrowserPip
            agentName="Ada"
            liveSessionId={SESSION_ID}
            onOpen={() => setOpened('column')}
            onTakeControl={() => setOpened('take-control')}
            panelOpen={false}
            slot={slot}
          />
        </div>
        <footer className="flex-none border-t border-[color:var(--sep)] p-3">
          <div className="rounded-xl border border-[color:var(--sep)] px-4 py-3 text-sm text-[color:var(--tx3)]">Message Ada</div>
          <output className="sr-only" data-testid="opened">{opened ?? ''}</output>
        </footer>
      </main>
    </div>
  )
}

const Window = ({ height, width }: { height: number; width: number }) => {
  const frame = params.get('frame') === 'desktop'
    ? { kind: 'desktop' as const, platform: (params.get('platform') ?? 'macos') as 'macos' | 'windows' }
    : { kind: 'pip' as const }
  return (
    <div
      className="overflow-hidden rounded-[10px] shadow-[0_18px_50px_var(--scrim)]"
      data-testid="float-frame"
      style={{ height, width }}
    >
      <FloatingBrowser frame={frame} onEnded={() => undefined} sessionId={SESSION_ID} />
    </div>
  )
}

const Fixture = () => {
  if (view === 'float') {
    return (
      <div className="flex min-h-screen items-start justify-start bg-[color:var(--rail)] p-8">
        <Window height={Number(params.get('h') ?? 320)} width={Number(params.get('w') ?? 480)} />
      </div>
    )
  }
  if (view === 'gallery') {
    return (
      <div className="flex min-h-screen flex-wrap items-start gap-8 bg-[color:var(--rail)] p-8">
        <Window height={210} width={340} />
        <Window height={320} width={500} />
        <Window height={480} width={780} />
      </div>
    )
  }
  return <Conversation />
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Browser miniature fixture root missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
world.tabs = fakeTabs()
void initializeLocalization().then(() => createRoot(root).render(
  <BrowserRouter>
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={api}>
        <AuthSessionContext.Provider value={session}>
          <BrowserFloatProvider>
            <div data-ready="true"><Fixture /></div>
          </BrowserFloatProvider>
        </AuthSessionContext.Provider>
      </ApiClientProvider>
    </QueryClientProvider>
  </BrowserRouter>,
))
