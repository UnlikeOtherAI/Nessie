import {
  BrowserControlError,
  createBrowserBackend,
  createBrowserControlProxy,
  type BrowserControlRequest,
} from '@unlikeotherai/kelpie-shared/browser-control'
import {
  actInBrowser,
  attachedPageChannel,
  closeLiveTab,
  CloudBrowserUnknownOutcomeError,
  liveTabs,
  observeBrowser,
  openLiveTab,
  selectLiveTab,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'

import { commonBrowserAction, commonBrowserRequest } from '../browser-control-actions.js'
import { isFatalToolExecutionError } from '../tool-execution-errors.js'
import { noteVisitedOrigin } from './origin-gate.js'
import { requestedSessionKind } from './browser-session-target.js'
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
import { filledDocumentRefusal, scrubVerbOutput, sessionScrub } from './secure-entry-output.js'
import { scheduleTabCapture } from './tab-capture.js'

import { refsFor } from './observed-references.js'
import { presentBrowserImage } from '../browser-images.js'
import type { BrowserImage } from '@unlikeotherai/kelpie-shared/browser-control'
import { reserveRunToolImageAttachment } from '../tool-image-attachments.js'

/** Common protocol, Nessie's existing owned-tab/CDP transport and product fences. */
export const runBrowserControl = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const request = commonBrowserRequest(args)
  if (!request || Object.keys(args).some((key) => key !== 'request' && key !== 'session')) {
    return { output: 'browser_control needs {request:{version:1,method,tabId?,params:{...}},session?}.', success: false }
  }
  const kind = requestedSessionKind(args)
  const drive = async (command: BrowserControlRequest): Promise<unknown> => {
    // Validate the closed grammar before creating or touching any tab.
    const preliminaryAction = commonBrowserAction(command)
    if (command.method === 'tab.screenshot' && (command.params.fullPage === true
      || command.params.format === 'jpeg' || command.params.quality !== undefined)) {
      throw new BrowserControlError('UNSUPPORTED', 'This browser captures viewport PNG screenshots only.')
    }
    const session = await liveSession(deps, context, kind)
    if (!session.ok) throw new BrowserControlError('SESSION_UNAVAILABLE', session.result.output)
    const cdp = await acquireCdp(poolFor(deps), session.sessionId)
    if (!cdp) throw new BrowserControlError('SESSION_UNAVAILABLE', 'The browser connection was lost. Open a new browser.')
    let acting = false
    let confirmGateSave: (() => void) | undefined
    try {
      const result = await withLockedLiveSession(deps, context, kind, session.sessionId, async (fresh, tx) => {
        const input = { cdp, sessionId: fresh.sessionId }
        const refs = refsFor(cdp)
        // Mask before JSON escaping or size bounds, including tab metadata.
        const scrub = await sessionScrub(deps, tx, fresh.sessionId)
        const tabInfo = (tab: { handle: string; url: string; title: string }) => ({
          id: tab.handle, url: scrub(tab.url).slice(0, 4096), title: scrub(tab.title).slice(0, 512),
        })
        if (command.method === 'tabs.list') {
          return (await liveTabs(tx, input)).map(tabInfo)
        }
        if (command.method === 'tabs.new') {
          acting = true
          const tab = await openLiveTab(tx, input)
          if (preliminaryAction) {
            await actInBrowser(attachedPageChannel(cdp), preliminaryAction)
            const gate = await originGateFor({ prisma: tx }, fresh.sessionId)
            if (gate) {
              noteVisitedOrigin(gate, command.params.url!)
              confirmGateSave = await writeOriginGate({ prisma: tx }, fresh.sessionId, gate)
            }
          }
          return tabInfo({ ...tab, url: command.params.url ?? tab.url })
        }
        const tab = (await liveTabs(tx, input)).find((candidate) => candidate.handle === command.tabId)
        if (!tab) throw new BrowserControlError('TAB_NOT_FOUND', 'This tab is not in your browser. Call tabs.list.')
        if (command.method === 'tabs.select') {
          acting = true
          await selectLiveTab(tx, { ...input, handle: tab.handle })
          return tabInfo(tab)
        }
        if (command.method === 'tabs.close') {
          acting = true
          const closed = await closeLiveTab(tx, { ...input, handle: tab.handle })
          if (closed.status !== 'closed') {
            acting = false
            throw new BrowserControlError('LAST_TAB', 'Close your last tab with browser_close.')
          }
          refs.invalidate(tab.handle)
          return null
        }
        // The approval hook judges this selected tab; dispatch never silently switches it.
        if (!tab.selected) throw new BrowserControlError('TAB_NOT_SELECTED', 'Call tabs.select for this tab before its page operations.')
        const page = attachedPageChannel(cdp)
        if (command.method === 'tab.screenshot') {
          const refusal = await filledDocumentRefusal(tx, { cdp, sessionId: fresh.sessionId })
          if (refusal) throw new BrowserControlError('SECURE_ENTRY_DOCUMENT', refusal.output)
          const shot = await page.call('Page.captureScreenshot', { format: 'png' })
          if (typeof shot.data !== 'string') throw new BrowserControlError('INVALID_RESULT', 'No screenshot was returned.')
          return { type: 'image', mimeType: 'image/png', data: shot.data }
        }
        if (command.method === 'tab.snapshot') {
          const observation = await observeBrowser(page, { scrub })
          return refs.snapshot(tab.handle, {
            ...observation, url: scrub(observation.url).slice(0, 4096), title: scrub(observation.title).slice(0, 512),
          }, command.params)
        }
        const nodeId = command.method === 'tab.click' || command.method === 'tab.type'
          ? refs.nodeId(tab.handle, command.params.ref) : undefined
        const action = commonBrowserAction(command, nodeId)
        if (!action) throw new BrowserControlError('UNSUPPORTED', 'This browser does not support this operation.')
        const gate = await originGateFor({ prisma: tx }, fresh.sessionId)
        acting = true
        refs.invalidate(tab.handle)
        const acted = await actInBrowser(page, action)
        const observation = await observeBrowser(page, { scrub })
        if (gate) {
          noteVisitedOrigin(gate, observation.url)
          confirmGateSave = await writeOriginGate({ prisma: tx }, fresh.sessionId, gate)
        }
        return { status: acted.status }
      })
      if (result && typeof result === 'object' && 'output' in result) {
        throw new BrowserControlError('SESSION_UNAVAILABLE', String(result.output))
      }
      confirmGateSave?.()
      if (acting) scheduleTabCapture(deps, session.sessionId)
      return result
    } catch (error) {
      // Predictable pre-gesture refusals are common failures. A gesture that may
      // have completed remains Nessie's fatal durable unknown-outcome fence.
      if (error instanceof BrowserControlError && !acting) throw error
      const failure = asToolFailure(error, acting)
      throw new BrowserControlError('COMMAND_FAILED', failure.output)
    }
  }
  const proxy = createBrowserControlProxy(createBrowserBackend({
    'tabs.list': drive, 'tabs.new': drive, 'tabs.select': drive, 'tabs.close': drive,
    'tab.snapshot': drive, 'tab.screenshot': drive, 'tab.goto': drive, 'tab.click': drive, 'tab.type': drive,
    'page.press': drive, 'page.scroll': drive,
  }, ['nessie-session', 'nessie-login', 'nessie-secure-entry', 'nessie-download']), {
    isFatalError: isFatalToolExecutionError,
  })
  const response = await proxy.call(request)
  if (!response.ok) response.error.message = await scrubVerbOutput(deps, context, response.error.message)
  if (!response.ok && response.error.mayHaveCompleted) throw new CloudBrowserUnknownOutcomeError()
  if (response.ok && request.method === 'tab.screenshot') {
    // The backend speaks the canonical image wire contract; presentation stores
    // bytes once and gives the model an attachment, just like executor images.
    if (!context.toolCallId) throw new Error('A browser screenshot needs a durable tool invocation.')
    const presented = await presentBrowserImage(deps.prisma, context.actorContext, response.value as BrowserImage, {
      admit: reserveRunToolImageAttachment({
        organizationId: context.actorContext.tenant.organizationId,
        runId: context.run.id,
        toolCallId: context.toolCallId,
      }),
    })
    return { ...presented, success: true, output: untrustedBrowserData(presented.output) }
  }
  return { output: untrustedBrowserData(JSON.stringify(response)), success: response.ok }
}
