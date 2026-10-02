import {
  actInBrowser,
  CLOUD_BROWSER_ERROR_CODES,
  CloudBrowserError,
  observeBrowser,
  personalBrowserGrantAllowsOrigin,
  renderObservation,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'
import { BROWSER_ACT_TOOL_ID } from '@nessie/runtime'
import { ExecutorBrowserActArgumentsSchema } from '@nessie/schemas'

import {
  asToolFailure,
  liveSession,
  observeWithinGrantedOrigin,
  poolFor,
  requireGrantedOrigin,
  untrustedBrowserData,
  withLockedLiveSession,
  type BrowserToolContext,
  type BrowserToolOutcome,
} from './browser-tool-access.js'
import { acquireCdp, originGateFor, writeOriginGate } from './session-pool.js'
import { noteVisitedOrigin } from './origin-gate.js'
import { scheduleTabCapture } from './tab-capture.js'
import { requestedSessionKind, verbArguments } from './browser-session-target.js'

export const runAct = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const parsed = ExecutorBrowserActArgumentsSchema.safeParse(verbArguments(args))
  if (!parsed.success) {
    return {
      output:
        'browser_act needs one of: {action:"navigate",url}, {action:"click",nodeId}, '
        + '{action:"type",nodeId,text}, {action:"press",key}, {action:"scroll",deltaY}.',
      success: false,
    }
  }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, BROWSER_ACT_TOOL_ID, kind)
  if (!session.ok) return session.result
  const pool = poolFor(deps)
  try {
    const cdp = await acquireCdp(pool, session.sessionId)
    if (!cdp) {
      return {
        output: 'The browser connection was lost. Open a new browser to continue.',
        success: false,
      }
    }
    let confirmGateSave: (() => void) | undefined
    let captureSessionId: string | null = null
    const outcome = await withLockedLiveSession(
      deps,
      context,
      BROWSER_ACT_TOOL_ID,
      kind,
      session.sessionId,
      async (fresh, tx) => {
        await requireGrantedOrigin(cdp, fresh.personalOrigins)
        if (parsed.data.action === 'navigate' && fresh.personalOrigins
          && !personalBrowserGrantAllowsOrigin(fresh.personalOrigins, parsed.data.url)) {
          throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'That site was not included in the private browser grant.')
        }
        const gate = await originGateFor({ prisma: tx }, fresh.sessionId)
        const result = await actInBrowser(cdp, parsed.data)
        await requireGrantedOrigin(cdp, fresh.personalOrigins)
        const observation = await observeWithinGrantedOrigin(
          cdp,
          fresh.personalOrigins,
          () => observeBrowser(cdp),
        )
        if (gate) {
          noteVisitedOrigin(gate, observation.url)
          // The session row is locked by this transaction. A base-client
          // UPDATE waits for our own lock until the entire gesture times out.
          confirmGateSave = await writeOriginGate({ prisma: tx }, fresh.sessionId, gate)
        }
        if (!fresh.personalOrigins) captureSessionId = fresh.sessionId
        return {
          output: untrustedBrowserData([
            `action: ${parsed.data.action} (${result.status})`,
            '',
            renderObservation(observation),
          ].join('\n')),
          success: true,
        }
      },
    )
    confirmGateSave?.()
    if (captureSessionId) scheduleTabCapture(deps, captureSessionId)
    return outcome
  } catch (error) {
    return asToolFailure(error, true)
  }
}
