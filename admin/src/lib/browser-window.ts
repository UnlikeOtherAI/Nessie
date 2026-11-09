import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isDesktopApp } from './desktop'

/**
 * A live browser in a window of its own — the desktop shell's answer to the
 * miniature's "pop out" light.
 *
 * Like a document window, it is an ordinary admin route
 * (`/browser-window/<sessionId>`) loaded on the origin the main window is
 * already signed in to, so it arrives authenticated and the same address
 * opens in a browser tab for anyone checking it. The shell keeps it above
 * other windows.
 */
export const browserWindowPath = (sessionId: string): string =>
  `/browser-window/${encodeURIComponent(sessionId)}`

/** The event the shell sends every window when a browser window has closed. */
export const BROWSER_WINDOW_CLOSED_EVENT = 'nessie://browser-window-closed'

/**
 * Ask the shell for the window. `false` rather than a throw when there is no
 * shell, when the shell predates the command, or when it refuses — the
 * caller then tries the next way of showing the browser.
 */
export const openBrowserWindow = async (input: { sessionId: string; title: string }): Promise<boolean> => {
  if (!isDesktopApp()) return false
  try {
    await invoke('desktop_open_browser_window', {
      sessionId: input.sessionId,
      title: input.title,
    })
    return true
  } catch {
    return false
  }
}

/** Calls back with the session id of each browser window the person closes. */
export const onBrowserWindowClosed = (callback: (sessionId: string) => void): (() => void) => {
  if (!isDesktopApp()) return () => undefined
  let stop: (() => void) | null = null
  let cancelled = false
  void listen<{ sessionId?: unknown }>(BROWSER_WINDOW_CLOSED_EVENT, ({ payload }) => {
    if (typeof payload.sessionId === 'string') callback(payload.sessionId)
  }).then((unlisten) => {
    if (cancelled) unlisten()
    else stop = unlisten
  }).catch(() => undefined)
  return () => {
    cancelled = true
    stop?.()
  }
}
