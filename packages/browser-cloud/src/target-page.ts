import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import { isPasswordInputNode } from './secure-entry-field.js'

/** Page commands used by the closed observation/action grammar. */
export type BrowserPageClient = {
  call: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>
  /**
   * Whether a node is an `<input type="password">`, read from the DOM agent.
   * A yes or a no, never the element: it lets an observation withhold a
   * password field's value whatever Chrome reports for it, without widening
   * what the channel itself can read.
   */
  isPasswordField: (backendNodeId: number) => Promise<boolean>
}

type TargetTransport = {
  call: (method: string, params: Record<string, unknown>, options: { sessionId: string }) =>
    Promise<Record<string, unknown>>
}

// Browser-wide commands, cookie reads and script evaluation are refused. No
// default attachment is consulted: changing the client's selected page cannot
// redirect this channel.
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
 * Bind the page grammar to one already-attached flat CDP session. The channel
 * only routes: it cannot select, list or close other tabs.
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
    isPasswordField: async (backendNodeId) => {
      try {
        const described = await transport.call('DOM.describeNode', { backendNodeId }, { sessionId })
        const node = described.node
        return isPasswordInputNode(node && typeof node === 'object' ? node : {})
      } catch {
        // A node that cannot be described any more is withheld, not shown.
        return true
      }
    },
  }
}

/**
 * The channel for the tab a connection is attached to — in a shared browser,
 * always its owner's own (`attachOwnedPage`). The verbs drive pages only
 * through it, so nothing they send can reach another owner's tab.
 */
export const attachedPageChannel = (cdp: TargetTransport & { pageSessionId: () => string | null }): BrowserPageClient =>
  createBrowserPageClient(cdp, cdp.pageSessionId() ?? '')
