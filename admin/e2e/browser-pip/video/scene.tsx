import { useEffect, useState, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initializeLocalization } from '../../../src/i18n/i18n'
import { AuthSessionContext, type AuthSessionContextValue } from '../../../src/providers/auth-session-context'
import { BrowserPip } from '../../../src/components/features/browser-cloud/pip/BrowserPip'
import { FloatingBrowser } from '../../../src/components/features/browser-cloud/pip/FloatingBrowser'
import '../../../src/styles.css'
import './scene.css'

/**
 * The stage for the browser demo video (`record.mjs`): a desktop with the
 * Nessie window on it, a conversation with Ada, and the real browser miniature
 * and pop-out window. The agent's browser is a real headless page the recorder
 * drives; its frames arrive through `window.__scenePush`, and a person's
 * gestures in the pop-out leave through `window.__sceneInputs`, exactly where
 * the product's canvas socket would carry them.
 */
const SESSION_ID = '9f8c1d2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f'
const USER_ID = 'scene-user'
/** The product's own cadences: a miniature frames slowly, a window it is watched in quickly. */
const WATCH_FRAME_MS = 1_500
const LIVE_FRAME_MS = 450

type Frame = { imageDataUrl: string; pageUrl: string; tabs: Array<{ id: string; title: string; url: string }> }
type Message = { id: number; text: string; who: 'agent' | 'user' }
type WindowGeometry = { height: number; left: number; top: number; visible: boolean; width: number }

declare global {
  interface Window {
    __sceneBrowser: (open: boolean) => void
    __sceneInputs: unknown[]
    __scenePush: (frame: Frame) => void
    __sceneSay: (message: Omit<Message, 'id'>) => void
    __sceneWindow: (geometry: Partial<WindowGeometry>) => void
    __sceneWorking: (working: boolean) => void
  }
}

const world = { controller: 'agent' as 'agent' | 'you', frame: null as Frame | null }
window.__sceneInputs = []

const detail = () => ({
  agentId: 'agent-ada', agentName: 'Ada', canControl: true,
  controlLeaseActive: world.controller === 'you',
  controlledByUserId: world.controller === 'you' ? USER_ID : null,
  endedAt: null, expiresAt: '2036-09-07T12:00:00.000Z', id: SESSION_ID, liveViewUrl: null,
  runId: 'run-1', sessionKind: 'team', shared: false, startedAt: '2036-09-07T11:00:00.000Z',
  status: 'active', tabs: [], viewerMode: world.controller === 'you' ? 'controller' : 'observer',
  viewport: { height: 800, width: 1280 },
})

const api = {
  delete: async () => {
    world.controller = 'agent'
    return undefined
  },
  get: async (path: string) => path.endsWith('/screenshot')
    ? { imageDataUrl: world.frame?.imageDataUrl ?? null }
    : detail(),
  post: async (path: string) => {
    if (path.endsWith('/control')) world.controller = 'you'
    return { controlling: true }
  },
} as unknown as ApiClient

/** The canvas socket: the latest frame at the product's cadence, gestures out to the recorder. */
class SceneSocket extends EventTarget {
  static OPEN = 1
  readyState = 1
  private sent: Frame | null = null
  private readonly timer: number

  constructor(url: string) {
    super()
    const emit = () => {
      const frame = world.frame
      if (!frame || frame === this.sent) return
      this.sent = frame
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
        imageDataUrl: frame.imageDataUrl, pageUrl: frame.pageUrl, tabs: frame.tabs, type: 'frame',
        viewport: { height: 800, width: 1280 },
      }) }))
    }
    window.setTimeout(emit, 0)
    this.timer = window.setInterval(emit, url.includes('watch=1') ? WATCH_FRAME_MS : LIVE_FRAME_MS)
  }

  send(raw: string): void {
    window.__sceneInputs.push(JSON.parse(raw))
  }

  close(): void {
    window.clearInterval(this.timer)
    this.readyState = 3
  }
}
window.WebSocket = Object.assign(function SceneWebSocket(url: string | URL) {
  return new SceneSocket(String(url))
}, { CLOSED: 3, CLOSING: 2, CONNECTING: 0, OPEN: 1 }) as unknown as typeof WebSocket
window.__scenePush = (frame) => {
  world.frame = frame
}

const session = {
  me: { context: { organizationId: 'scene-org', teamId: 'scene-team' }, user: { id: USER_ID } },
  token: 'scene-token',
} as unknown as AuthSessionContextValue
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Lights = () => (
  <span aria-hidden="true" className="scene-lights"><i /><i /><i /></span>
)

const Scene = () => {
  const [messages, setMessages] = useState<Message[]>([])
  const [working, setWorking] = useState(false)
  const [floating, setFloating] = useState(false)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [geometry, setGeometry] = useState<WindowGeometry>({
    height: 250, left: 820, top: 470, visible: false, width: 400,
  })
  const [pointer, setPointer] = useState({ x: 1180, y: 760 })
  useEffect(() => {
    window.__sceneSay = (message) => setMessages((current) => [...current, { ...message, id: current.length }])
    window.__sceneWorking = setWorking
    window.__sceneBrowser = setBrowserOpen
    window.__sceneWindow = (next) => setGeometry((current) => ({ ...current, ...next }))
    const move = (event: MouseEvent) => setPointer({ x: event.clientX, y: event.clientY })
    window.addEventListener('mousemove', move)
    return () => window.removeEventListener('mousemove', move)
  }, [])
  const windowStyle: CSSProperties = {
    height: geometry.height, left: geometry.left, top: geometry.top, width: geometry.width,
  }
  return (
    <div className="scene-desktop" data-ready="true">
      <div className="scene-app">
        <div className="scene-titlebar"><Lights /><span>Nessie</span></div>
        <div className="scene-app-body">
          <aside className="scene-rail">
            <strong>Northwind</strong>
            {['Ada', 'Design review', 'Launch plan', 'Support'].map((name) => (
              <span className={name === 'Ada' ? 'scene-rail-on' : undefined} key={name}>{name}</span>
            ))}
          </aside>
          <main className="scene-chat">
            <header className="scene-chat-head"><span className="scene-avatar">A</span>Ada</header>
            <div className="scene-feed-wrap">
              <div className="scene-feed">
                {messages.map((message) => (
                  <p className={`scene-message scene-message-${message.who}`} key={message.id}>{message.text}</p>
                ))}
                {working ? <p className="scene-working"><span /><span /><span /></p> : null}
              </div>
              <div className="browser-pip-slot">
                <BrowserPip
                  agentName="Ada"
                  onGone={() => undefined}
                  onOpen={() => undefined}
                  onPopOut={() => {
                    setFloating(true)
                    setGeometry((current) => ({ ...current, visible: true }))
                  }}
                  onTakeControl={() => undefined}
                  present={browserOpen && !floating}
                  sessionId={SESSION_ID}
                />
              </div>
            </div>
            <footer className="scene-composer">Message Ada</footer>
          </main>
        </div>
      </div>
      {floating ? (
        <div className={geometry.visible ? 'scene-window scene-window-on' : 'scene-window'} style={windowStyle}>
          <FloatingBrowser frame={{ kind: 'desktop', platform: 'macos' }} onEnded={() => undefined} sessionId={SESSION_ID} />
          <Lights />
        </div>
      ) : null}
      <svg
        aria-hidden="true"
        className="scene-pointer"
        height="28"
        style={{ transform: `translate(${pointer.x}px, ${pointer.y}px)` }}
        viewBox="0 0 24 28"
        width="24"
      >
        <path d="M2 1.5 L2 22 L7.6 16.8 L11.4 25 L15 23.4 L11.3 15.4 L18.6 15.4 Z" fill="#111" stroke="#fff" strokeLinejoin="round" strokeWidth="1.6" />
      </svg>
    </div>
  )
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Scene root missing.')
document.documentElement.dataset.theme = 'nessie'
void initializeLocalization().then(() => createRoot(root).render(
  <BrowserRouter>
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={api}>
        <AuthSessionContext.Provider value={session}>
          <Scene />
        </AuthSessionContext.Provider>
      </ApiClientProvider>
    </QueryClientProvider>
  </BrowserRouter>,
))
