import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'

/** Page commands used by the closed observation/action grammar. */
export type BrowserPageClient = {
  call: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>
}

type TargetTransport = {
  call: (method: string, params: Record<string, unknown>, options: { sessionId: string }) =>
    Promise<Record<string, unknown>>
}

// Browser-wide commands, cookie reads and arbitrary evaluation belong to the
// engine controller, never to a leased page channel. No default attachment is
// consulted: changing the legacy selected page cannot redirect this channel.
const PAGE_COMMANDS = new Set([
  'Accessibility.getFullAXTree',
  'DOM.getBoxModel',
  'DOM.scrollIntoViewIfNeeded',
  'DOM.focus',
  'Input.dispatchMouseEvent',
  'Input.insertText',
  'Input.dispatchKeyEvent',
  'Page.getLayoutMetrics',
  'Page.getNavigationHistory',
  'Page.captureScreenshot',
  'Page.navigate',
])

/**
 * Bind a page consumer to the controller's already-attached flat session.
 * The controller owns admission, serialization, revocation and the socket;
 * this channel owns only routing. It cannot select, list or close siblings.
 * It must not be mistaken for a profile grant or a broker ownership proof.
 */
export const createBrowserPageClient = (
  transport: TargetTransport,
  sessionId: string,
): BrowserPageClient => {
  if (!sessionId) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'No browser target is attached.')
  }
  return {
    call: (method, params = {}) => {
      if (!PAGE_COMMANDS.has(method)) {
        return Promise.reject(new CloudBrowserError(
          CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED,
          'This command is unavailable through a browser page channel.',
        ))
      }
      return transport.call(method, params, { sessionId })
    },
  }
}
