import {
  attachedPageChannel,
  actInBrowser,
  observeBrowser,
  renderObservation,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'
import { ExecutorBrowserActArgumentsSchema } from '@nessie/schemas'

import {
  asToolFailure,
  liveSession,
  poolFor,
  untrustedBrowserData,
  withLockedLiveSession,
  type BrowserToolContext,
  type BrowserToolOutcome,
} from './browser-tool-access.js'
import { acquireCdp, originGateFor, writeOriginGate } from './session-pool.js'
import { noteVisitedOrigin } from './origin-gate.js'
import { sessionScrub } from './secure-entry-output.js'
import { scheduleTabCapture } from './tab-capture.js'
import { requestedSessionKind, verbArguments } from './browser-session-target.js'
import { invalidateCommonBrowserReferences } from './observed-references.js'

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
  const session = await liveSession(deps, context, kind)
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
      kind,
      session.sessionId,
      async (fresh, tx) => {
        const gate = await originGateFor({ prisma: tx }, fresh.sessionId)
        const page = attachedPageChannel(cdp)
        invalidateCommonBrowserReferences(cdp)
        const result = await actInBrowser(page, parsed.data)
        const observation = await observeBrowser(page, { scrub: await sessionScrub(deps, tx, fresh.sessionId) })
        if (gate) {
          noteVisitedOrigin(gate, observation.url)
          // The session row is locked by this transaction. A base-client
          // UPDATE waits for our own lock until the entire gesture times out.
          confirmGateSave = await writeOriginGate({ prisma: tx }, fresh.sessionId, gate)
        }
        captureSessionId = fresh.sessionId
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
