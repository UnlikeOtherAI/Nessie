import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react'
import { createPortal } from 'react-dom'

import { isDesktopApp } from '../../../../lib/desktop'
import { onBrowserWindowClosed, openBrowserWindow } from '../../../../lib/browser-window'
import { adoptDocumentAppearance, documentPictureInPicture } from './document-pip'
import { FloatingBrowser } from './FloatingBrowser'

/** The size a browser first floats at: enough to read, small enough to keep beside work. */
const FLOAT_WIDTH = 480
const FLOAT_HEIGHT = 320

type BrowserFloat = {
  /** This device can put a browser in a window of its own. */
  available: boolean
  /** Sessions that are in a window of their own right now. */
  floating: ReadonlySet<string>
  /**
   * Put a browser in a window of its own, or bring its window forward.
   * Called from the press itself: a browser only opens a picture-in-picture
   * window for a person's gesture. False when no window could be made.
   */
  open: (sessionId: string, title: string) => Promise<boolean>
}

const BrowserFloatContext = createContext<BrowserFloat>({
  available: false,
  floating: new Set(),
  open: async () => false,
})

export const useBrowserFloat = (): BrowserFloat => useContext(BrowserFloatContext)

type PipWindow = { root: HTMLElement; sessionId: string; window: Window }

/**
 * Owns the browsers a person has popped out of the conversation.
 *
 * It sits in the authenticated shell, inside the selected team, so a popped
 * out browser stays open while the person goes to another conversation or
 * page — that is what it is for — and closes with the team it belongs to.
 *
 * Nessie Desktop makes a native window that stays above the others
 * (`desktop_open_browser_window`). A Chromium browser makes its
 * picture-in-picture window, into which this renders the same
 * `FloatingBrowser`. Elsewhere there is no window to make, and the miniature
 * draws no pop-out light.
 */
export const BrowserFloatProvider = ({ children }: PropsWithChildren) => {
  const [desktopFloating, setDesktopFloating] = useState<ReadonlySet<string>>(new Set())
  const [pip, setPip] = useState<PipWindow | null>(null)
  const available = isDesktopApp() || documentPictureInPicture() !== null

  useEffect(() => onBrowserWindowClosed((sessionId) => {
    setDesktopFloating((current) => {
      if (!current.has(sessionId)) return current
      const next = new Set(current)
      next.delete(sessionId)
      return next
    })
  }), [])

  // The window belongs to this team's shell: leaving the team closes it.
  useEffect(() => {
    if (!pip) return undefined
    const stopMirroring = adoptDocumentAppearance(pip.window.document)
    const closed = (): void => setPip((current) => current?.window === pip.window ? null : current)
    pip.window.addEventListener('pagehide', closed)
    return () => {
      stopMirroring()
      pip.window.removeEventListener('pagehide', closed)
    }
  }, [pip])
  const pipWindow = pip?.window ?? null
  useEffect(() => () => pipWindow?.close(), [pipWindow])

  const openPip = useCallback(async (sessionId: string, title: string): Promise<boolean> => {
    const api = documentPictureInPicture()
    if (!api) return false
    // One picture-in-picture window per page: a second browser takes its place.
    if (pip && !pip.window.closed) {
      pip.window.document.title = title
      setPip({ ...pip, sessionId })
      return true
    }
    try {
      const opened = await api.requestWindow({ height: FLOAT_HEIGHT, width: FLOAT_WIDTH })
      opened.document.title = title
      const root = opened.document.createElement('div')
      root.className = 'browser-float-root'
      opened.document.body.className = 'browser-float-body'
      opened.document.body.append(root)
      setPip({ root, sessionId, window: opened })
      return true
    } catch {
      return false
    }
  }, [pip])

  const open = useCallback(async (sessionId: string, title: string): Promise<boolean> => {
    if (isDesktopApp() && await openBrowserWindow({ sessionId, title })) {
      setDesktopFloating((current) => new Set(current).add(sessionId))
      return true
    }
    return openPip(sessionId, title)
  }, [openPip])

  const value = useMemo<BrowserFloat>(() => ({
    available,
    floating: pip ? new Set([...desktopFloating, pip.sessionId]) : desktopFloating,
    open,
  }), [available, desktopFloating, open, pip])

  return (
    <BrowserFloatContext.Provider value={value}>
      {children}
      {pip ? createPortal(
        <FloatingBrowser
          frame={{ kind: 'pip' }}
          key={pip.sessionId}
          onEnded={() => pip.window.close()}
          sessionId={pip.sessionId}
          visibilityDocument={pip.window.document}
        />,
        pip.root,
      ) : null}
    </BrowserFloatContext.Provider>
  )
}
