import {
  findLiveSessionsForRun,
  isBrowserSessionKind,
  releaseCloudBrowserSession,
  type BrowserSessionKind,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'

import { LoginSitesSchema } from './login-request-sites.js'
import { requestBrowserLogin } from './login-request.js'
import { captureTabsNow } from './tab-capture.js'
import { releaseCdp } from './session-pool.js'
import type { BrowserToolContext, BrowserToolOutcome } from './browser-tool-access.js'

/** Close the named browser, or every one the run holds. */
export const runClose = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  kind: BrowserSessionKind | null = null,
): Promise<BrowserToolOutcome> => {
  const open = await findLiveSessionsForRun(deps.prisma, context.run.id, kind)
  if (open.length === 0) return { output: kind ? `No ${kind} browser is open.` : 'No browser is open.', success: true }
  let confirmed = true
  for (const session of open) {
    await captureTabsNow(deps, session.id)
    releaseCdp(session.id)
    // Captured just above over the run's own socket.
    confirmed &&= await releaseCloudBrowserSession(deps, { sessionId: session.id, releasedBy: 'tool', skipCapture: true })
  }
  return {
    output: confirmed
      ? 'Browser closed.'
      : 'The browser was closed, but the provider did not confirm it stopped. '
        + 'It will be reaped automatically.',
    success: true,
  }
}

export const runLoginRequest = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome & { cardId?: string }> => {
  const service = typeof args.service === 'string' ? args.service.trim() : ''
  const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
  if (!service || !reason) {
    return { output: 'browser_login_request needs a service and a reason.', success: false }
  }
  if (args.session !== undefined && (!isBrowserSessionKind(args.session) || args.session === 'private')) {
    return {
      output: 'A sign-in is saved in session "personal" or "team"; a private browser keeps nothing.',
      success: false,
    }
  }
  const sites = LoginSitesSchema.safeParse(args.sites ?? [])
  if (!sites.success) return { output: 'sites needs at most six labels and tab handles from browser_control tabs.list.', success: false }
  return requestBrowserLogin(deps, context, {
    sites: sites.data,
    reason,
    service,
    session: args.session === 'personal' || args.session === 'team' ? args.session : null,
  })
}

