import {
  closeLiveTab,
  liveTabs,
  openLiveTab,
  selectLiveTab,
  type CloudBrowserDeps,
  type LiveTab,
} from '@nessie/browser-cloud'
import { BROWSER_TABS_TOOL_ID } from '@nessie/runtime'
import { BrowserTabsArgumentsSchema } from '@nessie/schemas'

import {
  asToolFailure,
  liveSession,
  poolFor,
  untrustedBrowserData,
  withLockedLiveSession,
  type BrowserToolContext,
  type BrowserToolOutcome,
} from './browser-tool-access.js'
import { requestedSessionKind, verbArguments } from './browser-session-target.js'
import { acquireCdp } from './session-pool.js'
import { scheduleTabCapture } from './tab-capture.js'

const describe = (tab: LiveTab): string =>
  `${tab.handle}${tab.selected ? ' (selected)' : ''}  ${tab.title || 'Untitled'} — ${tab.url || 'about:blank'}`

/**
 * `browser_tabs` — the agent's own tabs in its own live browser, by opaque
 * handle (`tab-handles.ts`). Under the same session lock as every other verb,
 * so a tab switch never lands between another verb's steps. A handle that is
 * not this browser's answers as a missing tab, whoever it belonged to.
 */
export const runTabs = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const parsed = BrowserTabsArgumentsSchema.safeParse(verbArguments(args))
  if (!parsed.success) {
    return {
      output: 'browser_tabs needs one of: {action:"list"}, {action:"open"}, {action:"select",tab}, '
        + '{action:"close",tab}, where tab is a handle from list.',
      success: false,
    }
  }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, BROWSER_TABS_TOOL_ID, kind)
  if (!session.ok) return session.result
  if (session.personalOrigins) {
    return {
      output: 'A one-time private sign-in browser has no tab tools. Keep working in its one tab.',
      success: false,
    }
  }
  const command = parsed.data
  try {
    const cdp = await acquireCdp(poolFor(deps), session.sessionId)
    if (!cdp) return { output: 'The browser connection was lost. Open a new browser to continue.', success: false }
    const outcome = await withLockedLiveSession(
      deps,
      context,
      BROWSER_TABS_TOOL_ID,
      kind,
      session.sessionId,
      async (fresh, tx): Promise<BrowserToolOutcome> => {
        const input = { cdp, sessionId: fresh.sessionId }
        const missing = (tab: string): BrowserToolOutcome => ({
          output: `No tab ${tab} in your browser. Call browser_tabs with action "list" for your tabs.`,
          success: false,
        })
        switch (command.action) {
          case 'list': {
            const tabs = await liveTabs(tx, input)
            return { output: untrustedBrowserData(tabs.map(describe).join('\n') || 'No tabs.'), success: true }
          }
          case 'open': {
            const tab = await openLiveTab(tx, input)
            return {
              output: `Opened ${tab.handle}, a blank tab, and selected it. Navigate it with browser_act.`,
              success: true,
            }
          }
          case 'select': {
            const tab = await selectLiveTab(tx, { ...input, handle: command.tab })
            if (!tab) return missing(command.tab)
            return { output: untrustedBrowserData(`Selected ${describe(tab)}`), success: true }
          }
          case 'close': {
            const closed = await closeLiveTab(tx, { ...input, handle: command.tab })
            if (closed.status !== 'closed') {
              return closed.status === 'missing' ? missing(command.tab) : {
                output: 'That is your only tab. Close the browser with browser_close instead.',
                success: false,
              }
            }
            return {
              output: untrustedBrowserData(`Closed ${closed.closed.handle}.${
                closed.selected ? ` Selected ${describe(closed.selected)}` : ''}`),
              success: true,
            }
          }
        }
      },
    )
    // The saved tabs follow, after the lock: a capture must not hold up the
    // next verb.
    if (command.action !== 'list' && outcome.success) scheduleTabCapture(deps, session.sessionId)
    return outcome
  } catch (error) {
    return asToolFailure(error, command.action !== 'list')
  }
}
