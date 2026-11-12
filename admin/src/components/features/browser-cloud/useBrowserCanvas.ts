import { useCallback, useEffect, useRef, useState } from 'react'
import type { BrowserViewport } from '@nessie/schemas'

import { useCloudBrowserScreenshot, type HumanBrowserInput } from '../../../facades/browser-cloud/hooks'
import { getBaseUrl } from '../../../lib/api-client'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
import { useAuthSession } from '../../../providers/AuthSessionProvider'

export type BrowserCanvasTab = { id: string; title: string; url: string }

/**
 * `live` is the canvas a person watches closely and may drive. `watch` is the
 * conversation's miniature: a slower picture on a socket the server refuses
 * every gesture on and never renews a claim from (`?watch=1`).
 */
export type BrowserCanvasMode = 'live' | 'watch'

export type BrowserCanvas = {
  /** The canvas socket is delivering frames; only then can a gesture be sent. */
  connected: boolean
  /** The best picture there is: the socket's latest frame, else the HTTP preview. */
  picture: string | null
  /** The HTTP preview failed while the socket was down. */
  pictureFailed: boolean
  pageUrl: string | null
  tabs: BrowserCanvasTab[]
  viewport: BrowserViewport | null
  /**
   * A gesture could not be confirmed. It is never replayed: the person resumes
   * deliberately, on a fresh connection.
   */
  inputStopped: boolean
  /** Clear the stop and open a fresh socket — Reconnect. */
  reconnect: () => void
  /** Clear the stop before taking control again. */
  resumeInput: () => void
  send: (input: HumanBrowserInput) => void
}

type BrowserCanvasOptions = {
  live: boolean
  mode?: BrowserCanvasMode
  /** The socket closed; the caller refreshes what it knows about the session. */
  onClosed?: () => void
  /**
   * The document whose visibility decides whether frames are worth fetching.
   * A popped-out picture-in-picture window is its own document: it stays on
   * screen, and keeps streaming, while the tab that opened it is hidden.
   */
  visibilityDocument?: Document
}

const useDocumentVisible = (target: Document): boolean => {
  const [visible, setVisible] = useState(() => target.visibilityState === 'visible')
  useEffect(() => {
    const update = (): void => setVisible(target.visibilityState === 'visible')
    update()
    target.addEventListener('visibilitychange', update)
    return () => target.removeEventListener('visibilitychange', update)
  }, [target])
  return visible
}

const canvasUrl = (sessionId: string, token: string, mode: BrowserCanvasMode): string => {
  const base = getBaseUrl()
  const url = base ? new URL(base) : new URL(window.location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = `/api/browser-sessions/${sessionId}/canvas`
  url.search = ''
  url.hash = ''
  url.searchParams.set('token', token)
  if (mode === 'watch') url.searchParams.set('watch', '1')
  return url.toString()
}

type FramePayload = {
  imageDataUrl?: unknown
  pageUrl?: unknown
  tabs?: Array<{ id?: unknown; title?: unknown; url?: unknown }>
  type?: string
  viewport?: { height?: unknown; width?: unknown }
}

const readTabs = (tabs: FramePayload['tabs']): BrowserCanvasTab[] | null =>
  Array.isArray(tabs)
    ? tabs.flatMap((tab) =>
      typeof tab.id === 'string' && typeof tab.title === 'string' && typeof tab.url === 'string'
        ? [{ id: tab.id, title: tab.title, url: tab.url }]
        : [])
    : null

/**
 * The remote browser's moving picture and the one way a gesture reaches it.
 *
 * Browserbase never renders in this document. Nessie streams frames over its
 * own authenticated socket and forwards a controller's closed set of gestures
 * over the server's sealed CDP connection, which keeps the picture genuinely
 * read-only for everyone who is not driving. While the socket is down the
 * HTTP screenshot stands in, as a picture only.
 *
 * One hook for every face that shows the browser — the column, full screen,
 * the conversation's miniature and a popped-out window — so they cannot drift
 * on how a frame is read, when the socket retries, or what a dropped gesture
 * means.
 */
export const useBrowserCanvas = (
  sessionId: string,
  { live, mode = 'live', onClosed, visibilityDocument = document }: BrowserCanvasOptions,
): BrowserCanvas => {
  const { token } = useAuthSession()
  const context = useRef(readTeamContentContext()).current
  const visible = useDocumentVisible(visibilityDocument)
  const [frame, setFrame] = useState<string | null>(null)
  const [connected, setConnected] = useState(false)
  const [viewport, setViewport] = useState<BrowserViewport | null>(null)
  const [tabs, setTabs] = useState<BrowserCanvasTab[]>([])
  const [pageUrl, setPageUrl] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [inputStopped, setInputStopped] = useState(false)
  const [stoppedIdentity, setStoppedIdentity] = useState<string | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const socketIdentity = useRef<string | null>(null)
  const closedRef = useRef(onClosed)
  closedRef.current = onClosed
  const identity = JSON.stringify([sessionId, token, mode, retry, live, visible])
  const [renderedIdentity, setRenderedIdentity] = useState<string | null>(null)
  const [deniedIdentity, setDeniedIdentity] = useState<string | null>(null)
  const active = live && visible && Boolean(token) && isCurrentTeamContent(context) && deniedIdentity !== identity
  const current = active && renderedIdentity === identity
  const fallback = useCloudBrowserScreenshot(sessionId, active && !(current && connected))

  useEffect(() => {
    if (!isCurrentTeamContent(context) || !live || !visible || !token) return undefined
    const socket = new WebSocket(canvasUrl(sessionId, token, mode))
    socketRef.current = socket
    socketIdentity.current = identity
    let retryTimer: number | null = null
    const retire = (): void => {
      if (socketRef.current === socket) {
        socketRef.current = null
        socketIdentity.current = null
        setRenderedIdentity(null)
        setConnected(false)
        setFrame(null)
        setViewport(null)
        setTabs([])
        setPageUrl(null)
        setInputStopped(false)
      }
      socket.close()
    }
    context.signal.addEventListener('abort', retire, { once: true })
    socket.addEventListener('message', (event) => {
      if (!isCurrentTeamContent(context) || socketRef.current !== socket) return
      try {
        const payload = JSON.parse(event.data) as FramePayload
        if (payload.type !== 'frame' || typeof payload.imageDataUrl !== 'string') return
        setRenderedIdentity(identity)
        setFrame(payload.imageDataUrl)
        if (typeof payload.pageUrl === 'string') setPageUrl(payload.pageUrl)
        if (typeof payload.viewport?.width === 'number' && typeof payload.viewport.height === 'number') {
          setViewport({ height: payload.viewport.height, width: payload.viewport.width })
        }
        const nextTabs = readTabs(payload.tabs)
        if (nextTabs) setTabs(nextTabs)
        setConnected(true)
      } catch { /* a malformed frame closes into the HTTP preview */ }
    })
    socket.addEventListener('close', (event) => {
      if (!isCurrentTeamContent(context) || socketRef.current !== socket) return
      retire()
      if (event.code === 4003) setDeniedIdentity(identity)
      setConnected(false)
      setFrame(null)
      setViewport(null)
      setTabs([])
      // A CDP failure is ambiguous. Stop the local gesture sequence and let the
      // HTTP preview be a picture only until a fresh socket reconnects.
      if (event.code !== 1000) { setStoppedIdentity(identity); setInputStopped(true) }
      if (event.code !== 4003) {
        retryTimer = window.setTimeout(() => {
          if (isCurrentTeamContent(context)) setRetry((attempt) => attempt + 1)
        }, 1_000)
      }
      // The socket can learn of a lease expiry before the session read polls.
      closedRef.current?.()
    })
    return () => {
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      context.signal.removeEventListener('abort', retire)
      retire()
    }
  }, [context, identity, live, mode, retry, sessionId, token, visible])

  const send = useCallback((input: HumanBrowserInput): void => {
    if (!active || !current || socketIdentity.current !== identity || !isCurrentTeamContent(context)) return
    const socket = socketRef.current
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'input', input }))
      return
    }
    // Never replay through HTTP. A socket that died after accepting a frame is
    // ambiguous, so a fresh control connection starts a new sequence.
    setStoppedIdentity(identity)
    setInputStopped(true)
  }, [active, context, current, identity])
  const reconnect = useCallback(() => {
    setInputStopped(false)
    setRetry((attempt) => attempt + 1)
  }, [])
  const resumeInput = useCallback(() => setInputStopped(false), [])

  return {
    connected: current && connected,
    inputStopped: active && stoppedIdentity === identity && inputStopped,
    pageUrl: current ? pageUrl : null,
    picture: active ? (current ? frame : null) ?? fallback.data?.imageDataUrl ?? null : null,
    pictureFailed: active && fallback.isError,
    reconnect,
    resumeInput,
    send,
    tabs: current ? tabs : [],
    viewport: current ? viewport : null,
  }
}
