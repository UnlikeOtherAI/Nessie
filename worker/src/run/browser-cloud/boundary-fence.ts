import { BROWSER_FINANCIAL_BLOCKED_SITES_KEY, readBrowserFinancialSites } from '@nessie/runtime'
import {
  attachedPageChannel, currentPageUrl, draftsOnlyRequestRefusal, findLiveSessionsForRun,
  installRequestFence, liveTabs, observeBrowser, type CdpClient, type CloudBrowserDeps, type RequestFenceClient,
} from '@nessie/browser-cloud'
import type { BoundaryNoticeReason } from '@nessie/schemas'

import { recordFinancialBoundaryRefusal } from '../execute/financial-boundary-notice.js'
import type { BrowserToolContext, BrowserToolOutcome } from './browser-tool-access.js'
import { poolFor } from './browser-tool-access.js'
import { acquireCdp, browserFenceTargets, originGateFor } from './session-pool.js'
import { sessionScrub } from './secure-entry-output.js'
import { requestedSessionKind, verbArguments } from './browser-session-target.js'
import { reviewBrowserAction } from './boundary-review.js'

const addedSites = async (context: BrowserToolContext): Promise<string[]> => {
  const setting = await context.prisma.scopedSetting.findFirst({
    where: { organizationId: context.channel.organizationId, scope: 'organization',
      key: BROWSER_FINANCIAL_BLOCKED_SITES_KEY },
    select: { value: true },
  })
  return readBrowserFinancialSites(setting?.value)
}

const refusal = async (
  context: BrowserToolContext, reason: BoundaryNoticeReason, target: string,
): Promise<BrowserToolOutcome> => {
  if (context.runContext) await recordFinancialBoundaryRefusal(
    context.prisma, context.runContext, context.actorContext, {
    layer: 'browser', reason, target,
    },
  )
  return {
    output: 'The drafts-only boundary stopped this browser action. A person must do it themselves.', success: false,
  }
}
export const ensureBrowserBoundaryFence = async (
  deps: CloudBrowserDeps, context: BrowserToolContext, cdp: CdpClient, sessionId: string,
): Promise<boolean> => {
  if (context.runContext?.run.financialBoundary !== 'drafts_only') return true
  if (!cdp.onProtocolEvent || !('attachToTarget' in cdp) || !cdp.pageTargetId?.()) return false
  const pages = await browserFenceTargets(poolFor(deps), sessionId)
  if (!pages) return false
  const page = cdp.pageTargetId!()!
  if (pages.has(page)) return true
  try {
    await installRequestFence(cdp as RequestFenceClient, {
      addedBlockedSites: () => addedSites(context),
      humanControls: async () => {
        const session = await deps.prisma.cloudBrowserSession.findUnique({
          where: { id: sessionId }, select: { controlledByUserId: true, controlClaimedAt: true },
        })
        return Boolean(session?.controlledByUserId && session.controlClaimedAt
          && session.controlClaimedAt.getTime() > Date.now() - 90_000)
      },
      denied: async (reason, host) => { await refusal(context, reason, host) },
    })
    pages.add(page)
    return true
  } catch { return false }
}

/** Every verb rechecks the live origin, including tabs a person left behind. */
export const browserBoundaryGuard = async (
  deps: CloudBrowserDeps, context: BrowserToolContext, tool: string, args: Record<string, unknown>,
): Promise<BrowserToolOutcome | null> => {
  if (context.runContext?.run.financialBoundary !== 'drafts_only') return null
  if (tool === 'browser_close') return null
  const command = verbArguments(args)
  const address = tool === 'browser_open' ? args.url
    : command.action === 'navigate' ? command.url : undefined
  if (typeof address === 'string') {
    const reason = draftsOnlyRequestRefusal(address, true, await addedSites(context))
    if (reason) {
      let host = 'invalid address'
      try { host = new URL(address).hostname } catch { /* the invalid address was already refused */ }
      return refusal(context, reason, host)
    }
  }
  const sessions = await findLiveSessionsForRun(deps.prisma, context.run.id, requestedSessionKind(args))
  for (const session of sessions) {
    const cdp = await acquireCdp(poolFor(deps), session.id)
    if (!cdp || !await ensureBrowserBoundaryFence(deps, context, cdp, session.id)) {
      return refusal(context, 'risky_action', 'browser fence unavailable')
    }
    if (typeof args.tab === 'string') {
      const target = (await liveTabs(deps.prisma, { cdp, sessionId: session.id }))
        .find((tab) => tab.handle === args.tab)
      if (target && target.url !== 'about:blank') {
        const targetReason = draftsOnlyRequestRefusal(target.url, true, await addedSites(context))
        if (targetReason) return refusal(context, targetReason, new URL(target.url).hostname)
      }
    }
    const page = attachedPageChannel(cdp)
    const url = await currentPageUrl(page)
    if (!url) return refusal(context, 'risky_action', 'browser origin unavailable')
    const reason = url === 'about:blank' ? null : draftsOnlyRequestRefusal(url, true, await addedSites(context))
    if (reason) return refusal(context, reason, new URL(url).hostname)
    const gesture = command.action === 'click' || command.action === 'type'
      || command.action === 'press' && ['Enter', 'Space', ' '].includes(String(command.key))
    if (tool === 'browser_act' && gesture) {
      const gate = await originGateFor(poolFor(deps), session.id)
      const authenticated = !gate || gate.authenticatedOrigins.has(new URL(url).origin)
      if (authenticated) {
        const observation = await observeBrowser(page, {
          scrub: await sessionScrub(deps, deps.prisma, session.id),
        })
        if (!await reviewBrowserAction(
          observation, typeof command.nodeId === 'number' ? command.nodeId : undefined,
          context.browserBoundaryReviewer, String(command.action),
        )) return refusal(context, 'risky_action', new URL(url).hostname)
      }
    }
  }
  return null
}
