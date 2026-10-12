import { attachedPageChannel, currentPageUrl, findLiveSessionsForRun, liveTabs } from '@nessie/browser-cloud'
import { BROWSER_ACT_TOOL_ID, BROWSER_CONTROL_TOOL_ID } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { ExecutorBrowserActArgumentsSchema } from '@nessie/schemas'

import type { RunContext } from '../execute/types.js'
import { requestedSessionKind, verbArguments } from './browser-session-target.js'
import { evaluateOriginGate, noteVisitedOrigin } from './origin-gate.js'
import { acquireCdp, originGateFor, saveOriginGate } from './session-pool.js'
import { commonBrowserAction, commonBrowserRequest } from '../browser-control-actions.js'

/**
 * The cross-origin write gate, as an approval rather than a refusal.
 *
 * Refusing outright was safer but wrong in one common case: an agent signed
 * in to one service, asked to carry something into a form on another ("find
 * the invoice number in my mail, put it in the vendor portal"). That is a real
 * task, and only the person can say whether this particular one is theirs.
 *
 * So the ask is narrow — a write, on an origin this browser is not signed in
 * to, after it has visited one that it is — and everything else passes
 * without a prompt. Returning `{escalate:false}` still *claims* the decision,
 * which keeps `browser_act` off the send-as-you standing-consent path that
 * has nothing to do with browsers.
 */
export const buildBrowserActApprovalHook = (
  prisma: PrismaClient,
  context: RunContext,
) =>
  async (input: { toolName: string; args: Record<string, unknown> }) => {
    if (input.toolName !== BROWSER_ACT_TOOL_ID && input.toolName !== BROWSER_CONTROL_TOOL_ID) return null

    const common = input.toolName === BROWSER_CONTROL_TOOL_ID ? commonBrowserRequest(input.args) : null
    let action
    try { action = common ? commonBrowserAction(common) : verbArguments(input.args) } catch {
      return { escalate: false }
    }
    const parsed = ExecutorBrowserActArgumentsSchema.safeParse(action)
    if (!parsed.success) return { escalate: false }

    // The browser the act will drive: the one named, or the only one open.
    const open = await findLiveSessionsForRun(prisma, context.run.id, requestedSessionKind(input.args))
    const session = open.length === 1 ? open[0] : null
    if (!session) return { escalate: false }

    // The gate comes from the session row, not from this process: a run that
    // suspended for one of these approvals is resumed by whichever worker
    // claims it, and that worker opened nothing. This used to read a pool miss
    // as "nothing to gate" and pass — which let the resumed run make exactly
    // the write the person was asked about (audit 8.1).
    const pool = { prisma }
    const gate = await originGateFor(pool, session.id)
    if (!gate) {
      // Genuinely absent: released, expired, or a capability this deployment
      // cannot open. The write may still be the cross-origin one, and nothing
      // here can say it is not, so a person decides.
      return {
        escalate: true,
        reason:
          'This browser’s cross-origin safety state could not be read, so there is no '
          + 'way to tell whether this action types into a site the browser is signed in '
          + 'to or into a different one. If this is part of what you asked for, approve '
          + 'it; otherwise ask the agent to open a fresh browser.',
        contextExtra: { browserAction: parsed.data.action },
        requiredApproverUserId: context.run.principalUserId ?? null,
      }
    }

    // Asked, not remembered: a page can redirect itself between two tool
    // calls, and a gate keyed on the last URL *we* navigated to would judge
    // an attacker's origin to be the signed-in one. Falls back to the cached
    // value only if the browser cannot answer.
    const cdp = await acquireCdp(pool, session.id).catch(() => null)
    if (common?.tabId && cdp) {
      const tab = (await liveTabs(prisma, { cdp, sessionId: session.id }))
        .find((candidate) => candidate.handle === common.tabId)
      // A missing or nonselected tab is a pre-gesture refusal in dispatch. It
      // cannot get an approval for one page and silently act on another.
      if (!tab?.selected) return { escalate: false }
    }
    const liveUrl = cdp ? await currentPageUrl(attachedPageChannel(cdp)) : null
    const url = liveUrl ?? gate.currentUrl
    if (!url) return { escalate: false }
    if (liveUrl) {
      noteVisitedOrigin(gate, liveUrl)
      await saveOriginGate(pool, session.id, gate)
    }

    const verdict = evaluateOriginGate(gate, url, parsed.data)
    if (verdict.allowed) return { escalate: false }

    return {
      escalate: true,
      reason: verdict.reason,
      // Address-free, like the mail gate's: an origin names a site, never a
      // person's page content, and the approvals surface is read by owners.
      contextExtra: {
        browserAction: parsed.data.action,
        targetOrigin: new URL(url).origin,
      },
      // The person whose ask started the run is the one who can say whether
      // this crossing is part of what they wanted.
      requiredApproverUserId: context.run.principalUserId ?? null,
    }
  }
