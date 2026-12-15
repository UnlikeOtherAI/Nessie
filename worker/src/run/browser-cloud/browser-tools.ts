import { kelpieSendingBrowser } from '@nessie/runtime/kelpie'
import {
  agentBrowserLoginStatus,
  attachedPageChannel,
  browserTeamForChannel,
  ensureAgentBrowser,
  listAgentBrowserTabs,
  newTabHandle,
  observeBrowser,
  openCloudBrowserSession,
  recordTabHandles,
  releaseCloudBrowserSession,
  renderObservation,
  restoreBrowserTabs,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'
import {
  BROWSER_ACT_TOOL_ID,
  BROWSER_CONTROL_TOOL_ID,
  BROWSER_CLOSE_TOOL_ID,
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_LOGIN_REQUEST_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  BROWSER_SECRET_FILL_TOOL_ID,
  BROWSER_SECRET_REQUEST_TOOL_ID,
  BROWSER_TABS_TOOL_ID,
} from '@nessie/runtime'
import {
  ExecutorBrowserObserveArgumentsSchema,
  ExecutorBrowserOpenArgumentsSchema,
  type BrowserViewport,
} from '@nessie/schemas'

import { captureWorkerRemoteFault } from '../../instrument.js'
import { isFatalToolExecutionError } from '../tool-execution-errors.js'
import type { AgenticToolResult } from '../tool-types.js'
import { summarizeToolInput, truncateToolResult } from '../tool-util.js'
import { downloadFromBrowser } from './download.js'
import {
  noteVisitedOrigin,
  readAuthenticatedOrigins,
  serialiseOriginGate,
  type OriginGateState,
} from './origin-gate.js'
import {
  acquireCdp,
  capabilitySealSecret,
  originGateFor,
  registerSession,
  releaseCdp,
  saveOriginGate,
} from './session-pool.js'
import { chooseRunBrowserSession, requestedSessionKind } from './browser-session-target.js'
import { runClose, runLoginRequest } from './browser-tool-terminal.js'
import { runAct } from './browser-tool-act.js'
import { runBrowserControl } from './browser-control.js'
import { hasBrowserElement, resolveBrowserElement } from './observed-references.js'
import { runTabs } from './browser-tool-tabs.js'
import { runSecretFill, runSecretRequest } from './secret-entry.js'
import { filledDocumentRefusal, scrubVerbOutput, sessionScrub } from './secure-entry-output.js'
import { scheduleTabCapture } from './tab-capture.js'
import {
  asToolFailure,
  liveSession,
  mayUseSignedInBrowser,
  recordBrowserDisclosure,
  poolFor,
  untrustedBrowserData,
  unavailable,
  withLockedLiveSession,
  type BrowserToolContext,
  type BrowserToolOutcome,
} from './browser-tool-access.js'

export { browserDisclosureScope, mayUseSignedInBrowser } from './browser-tool-access.js'

const depsFor = (context: BrowserToolContext): CloudBrowserDeps | null => context.cloudBrowser ?? null



const runOpen = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const parsed = ExecutorBrowserOpenArgumentsSchema.safeParse({ url: args.url })
  if (!parsed.success) {
    return { output: 'browser_open needs an https url.', success: false }
  }
  try {
    // Which session: the plan's table, decided from the database for this
    // agent, this conversation and the person it is for — never from what the
    // model asked alone. A team agent never reaches a personal session.
    const facts = context
    const choice = await chooseRunBrowserSession(facts, requestedSessionKind(args))
    if ('refused' in choice) {
      return {
        output: choice.refused === 'no_team'
          ? 'This conversation is not in a team, so it has no team or personal browser. '
            + 'Open one with session "private".'
          : 'A personal browser opens only in the person’s own private conversation with '
            + 'their personal agent or a global agent, never for a team agent. Use session '
            + '"team" or "private".',
        success: false,
      }
    }
    let agentBrowser: {
      id: string
      connectionId: string
      browserbaseContextId: string
      principalUserId: string | null
      hasLogins: boolean
      viewport: BrowserViewport
    } | undefined

    if (choice.kind !== 'private') {
      const principalUserId = choice.kind === 'personal' ? choice.userId : null
      const browser = await ensureAgentBrowser(deps, {
        organizationId: context.channel.organizationId,
        teamId: choice.teamId,
        principalUserId,
      })
      if (!agentBrowserLoginStatus(browser).permitsSensitiveUse) {
        return {
          output: 'This team browser has a sign-in nobody confirmed for the whole team. Reset it before the agent can use it again.',
          success: false,
        }
      }
      // An unattended run has nobody to answer for opening somebody's signed-in
      // browser, and a schedule quietly acting inside a person's account is a
      // different consent from "help me now".
      //
      // "Somebody asked for this" is `run.interactive`, which is a live human
      // turn and never automation — NOT `run.principalUserId`, which is the
      // binding's principal and is null for every ordinary conversation with
      // the Personal Assistant, so reading it would lock the agent out of a
      // browser its person just signed in through the sign-in card.
      //
      // A personal session additionally has to be *that* person's turn.
      if (!mayUseSignedInBrowser({
        interactive: context.run.interactive,
        loginCount: browser.loginCount,
        originatingUserId: context.run.originatingUserId,
        principalUserId,
      })) {
        return {
          output: context.run.interactive === true
            ? 'This browser is signed in to somebody else’s services, so only they '
              + 'can use it. Open a throwaway browser instead, with session "private".'
            : 'This browser is signed in to services, so it can only be used in a '
              + 'run somebody asked for — not on a schedule. Open a throwaway '
              + 'browser instead, with session "private".',
          success: false,
        }
      }
      agentBrowser = {
        id: browser.id,
        connectionId: browser.connectionId,
        browserbaseContextId: browser.browserbaseContextId,
        principalUserId: browser.principalUserId,
        hasLogins: browser.loginCount > 0,
        viewport: browser.viewport,
      }
      if (browser.loginCount > 0) {
        // Register before the first page load. A personal session stays in its
        // owner's user scope. A verified, confirmed team jar carries the team
        // audience; authenticated throwaway sessions retain their agent scope.
        const sharedTeamId = choice.kind === 'team' && browser.kind === 'team'
          && browser.teamId === choice.teamId && choice.teamId === context.actorContext.tenant.teamId
          ? choice.teamId : null
        recordBrowserDisclosure(context, browser.principalUserId, sharedTeamId)
      }
    }

    const gate: OriginGateState = {
      authenticatedOrigins: new Set(),
      currentUrl: null,
      touchedAuthenticated: false,
    }
    const opened = await openCloudBrowserSession(deps, {
      organizationId: context.channel.organizationId,
      billingPayer: context.actorContext.actionContext.billingOrigin?.uoaIdentity ? {
        userId: context.actorContext.actionContext.billingOrigin.userId,
        uoaIdentity: context.actorContext.actionContext.billingOrigin.uoaIdentity,
      } : undefined,
      runId: context.run.id,
      threadId: context.run.threadId,
      agentId: context.agentId,
      // The person using a saved browser is separate from the immutable billing payer.
      requestedByUserId: choice.kind === 'personal' && context.run.interactive === true
        ? choice.userId
        : context.run.principalUserId ?? null,
      // A private session saves no website sign-ins, but its content and billing
      // attribution still use the conversation's team: the same resolution as the others,
      // never the channel's own `teamId`, which in an assistant home is a
      // hidden system team.
      teamId: choice.kind === 'private'
        ? await browserTeamForChannel(facts.prisma, {
          channelId: context.channel.id,
          organizationId: context.channel.organizationId,
        })
        : choice.teamId,
      // Sealed onto the row in the same statement that flips it to `active`,
      // so no worker ever sees a live session it cannot re-attach to.
      encryptionSecret: capabilitySealSecret(),
      originGate: serialiseOriginGate(gate),
      ...(agentBrowser ? { agentBrowser } : {}),
    })
    const pool = poolFor(deps)
    registerSession(opened.sessionId, opened.connectUrl, gate)
    // Anything that fails from here on has a live remote session behind it,
    // which would otherwise bill to its TTL and hold this run's only slot
    // while the model is told the browser never opened.
    const abandon = async (message: string): Promise<BrowserToolOutcome> => {
      releaseCdp(opened.sessionId)
      await releaseCloudBrowserSession(deps, {
        sessionId: opened.sessionId,
        releasedBy: 'open_failed',
        // A browser that failed to open must not overwrite the agent's tabs.
        skipCapture: true,
      }).catch(() => undefined)
      return { output: message, success: false }
    }

    let cdp
    try {
      // The opener of a new browser holds the page it starts on; a joiner gets
      // a tab of its own.
      cdp = await acquireCdp(pool, opened.sessionId, { claimUnheld: !opened.joined })
    } catch (error) {
      return abandon(`The browser could not be reached after opening: ${
        error instanceof Error ? error.message : String(error)}`)
    }
    if (!cdp) {
      return abandon('The browser could not be reached after opening.')
    }
    try {
      registerSession(opened.sessionId, opened.connectUrl, gate)
      const cdp = await acquireCdp(pool, opened.sessionId)
      if (!cdp) {
        throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'The browser could not be reached.')
      }
      if (agentBrowser?.hasLogins) {
        // Read once, before the first page: which origins this browser can act
        // as somebody on is a property of its cookies, not of what it visits.
        gate.authenticatedOrigins = await readAuthenticatedOrigins(cdp)
      }
      if (agentBrowser) {
        // The agent's browser comes back the way it was left: the page it
        // asked for takes the working tab, and every other tab it had opens
        // again behind it. Only its own tabs — in a team session another
        // agent's are never reopened here. Swapping the first tab rather than
        // adding one is what keeps the count from growing by one on every open.
        const stored = await listAgentBrowserTabs(deps.prisma, {
          organizationId: context.channel.organizationId,
          agentBrowserId: agentBrowser.id,
          owner: { agentId: context.agentId },
        })
        // Each tab comes back under its handle (`browser_tabs`); the working
        // tab keeps one only when it is a remembered tab's own address.
        const working = stored.find((tab) => tab.url === parsed.data.url)
        const reopened = [
          { url: parsed.data.url, handle: working?.handle ?? newTabHandle() },
          // The requested page may be one of the stored tabs; it must not
          // come back a second time behind itself.
          ...stored.slice(1).filter((tab) => tab.url !== parsed.data.url),
        ]
        const placed: Array<{ handle: string; targetId: string }> = []
        await restoreBrowserTabs(cdp, reopened, (index, targetId) => {
          const handle = reopened[index]?.handle
          if (handle) placed.push({ handle, targetId })
        })
        await recordTabHandles(deps.prisma, {
          placed,
          selectedTargetId: placed[0]?.targetId ?? null,
          sessionId: opened.sessionId,
        })
      } else {
        await cdp.call('Page.navigate', { url: parsed.data.url })
      }
      noteVisitedOrigin(gate, parsed.data.url)
      // The cookie read and the first navigation are what make the gate mean
      // anything; a worker that resumes this run must not start from empty.
      await saveOriginGate(pool, opened.sessionId, gate)
      const observation = await observeBrowser(cdp)
      scheduleTabCapture(deps, opened.sessionId)
      return { output: untrusted(renderObservation(observation)), success: true }
    } catch (error) {
      return abandon(`That page could not be opened: ${
        error instanceof Error ? error.message : String(error)}`)
    }
    const observation = await observeBrowser(attachedPageChannel(cdp), {
      scrub: await sessionScrub(deps, deps.prisma, opened.sessionId),
    })
    scheduleTabCapture(deps, opened.sessionId)
    return {
      output: untrustedBrowserData(renderObservation(observation)),
      success: true,
    }
  } catch (error) {
    const expectedRefusal = isCloudBrowserError(error)
      && (error.code === CLOUD_BROWSER_ERROR_CODES.CAPACITY
        || error.code === CLOUD_BROWSER_ERROR_CODES.SESSION_ALREADY_OPEN)
    if (!expectedRefusal && (!isCloudBrowserError(error) || error.status === undefined || error.status >= 500)) {
      captureWorkerRemoteFault(error, 'browser_cloud', 'tool_open_failed')
    }
    return asToolFailure(error, false)
  }
}

const runObserve = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const parsed = ExecutorBrowserObserveArgumentsSchema.safeParse({ includeScreenshot: args.includeScreenshot })
  if (!parsed.success) {
    return { output: 'browser_observe takes an optional includeScreenshot flag.', success: false }
  }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, kind)
  if (!session.ok) return session.result
  try {
    const cdp = await acquireCdp(poolFor(deps), session.sessionId)
    if (!cdp) {
      return {
        output: 'The browser connection was lost. Open a new browser to continue.',
        success: false,
      }
    }
    return await withLockedLiveSession(
      deps,
      context,
      kind,
      session.sessionId,
      async (fresh, tx) => {
        const observation = await observeBrowser(attachedPageChannel(cdp), {
          ...parsed.data,
          scrub: await sessionScrub(deps, tx, fresh.sessionId),
        })
        return { output: untrustedBrowserData(renderObservation(observation)), success: true }
      },
    )
  } catch (error) {
    return asToolFailure(error, false)
  }
}



const runDownload = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  if (!hasBrowserElement(args)) {
    return { output: 'browser_download needs a ref from browser_control tab.snapshot.', success: false }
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
    return await withLockedLiveSession(
      deps,
      context,
      kind,
      session.sessionId,
      async (fresh, tx) => {
        const filled = await filledDocumentRefusal(tx, { cdp, sessionId: fresh.sessionId })
        if (filled) return filled
        const nodeId = await resolveBrowserElement(tx, { cdp, sessionId: fresh.sessionId, args })
        return downloadFromBrowser(cdp, context, {
          gate: await originGateFor(pool, fresh.sessionId),
          nodeId,
        })
      },
    )
  } catch (error) {
    return asToolFailure(error, false)
  }
}

const verbFor = (
  toolName: string,
): ((
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
) => Promise<BrowserToolOutcome & { cardId?: string }>) | null => {
  switch (toolName) {
    case BROWSER_CONTROL_TOOL_ID:
      return runBrowserControl
    case BROWSER_OPEN_TOOL_ID:
      return runOpen
    case BROWSER_OBSERVE_TOOL_ID:
      return runObserve
    case BROWSER_ACT_TOOL_ID:
      return runAct
    case BROWSER_CLOSE_TOOL_ID:
      return (deps, context, args) => runClose(deps, context, requestedSessionKind(args))
    case BROWSER_LOGIN_REQUEST_TOOL_ID:
      return runLoginRequest
    case BROWSER_DOWNLOAD_TOOL_ID:
      return runDownload
    case BROWSER_TABS_TOOL_ID:
      return runTabs
    case BROWSER_SECRET_REQUEST_TOOL_ID:
      return runSecretRequest
    case BROWSER_SECRET_FILL_TOOL_ID:
      return runSecretFill
    default:
      return null
  }
}

/**
 * Returns null when the tool is not one of ours, and otherwise the settled
 * result — following `dispatchKbTool` rather than the `wrapTool` thunk shape,
 * because `wrapTool` converts every throw into `success: false`. That would
 * swallow the unknown-outcome error, feeding a model an invented "it failed"
 * for an action that may well have gone through.
 */
export const cloudBrowserTool = (
  toolName: string,
  args: Record<string, unknown>,
  context: BrowserToolContext,
): Promise<AgenticToolResult> | null => {
  const verb = verbFor(toolName)
  if (!verb) return null
  const inputSummary = summarizeToolInput(args)
  const deps = depsFor(context)
  // A password entered through a secure-entry card is masked in whatever text
  // the verb returns, before anything bounds it (`secure-entry-output.ts`).
  const scrub = (text: string): Promise<string> =>
    (deps ? scrubVerbOutput(deps, context, text) : Promise.resolve(text))
  const settle = async (): Promise<AgenticToolResult> => {
    try {
      if (toolName === BROWSER_OPEN_TOOL_ID && context.run.interactive && context.run.messageId
        && args.requestedCloud !== true) {
        const { actor, actionContext } = context.actorContext
        const person = actor.actorType === 'user' ? actor.actorId : actionContext.effectiveUserId
        if (person && await kelpieSendingBrowser(context.prisma, context.run, person)) {
          return { inputSummary, success: false,
            output: 'Use kelpie_browsers with action=open for this Nessie app. It opens the selected or sending computer automatically.' }
        }
      }
      const outcome = deps ? await verb(deps, context, args) : unavailable
      return {
        inputSummary,
        output: truncateToolResult(await scrub(outcome.output)),
        success: outcome.success,
        ...(outcome.imageRefs ? { imageRefs: outcome.imageRefs } : {}),
        // Parks the run on the card: decided after dispatch, because the card
        // has to exist before anybody can press it.
        ...(outcome.cardId ? { pendingInput: { cardId: outcome.cardId } } : {}),
      }
    } catch (error) {
      // An ambiguous outcome aborts the batch instead of becoming model input.
      if (isFatalToolExecutionError(error)) throw error
      captureWorkerRemoteFault(error, 'browser_cloud', 'tool_dispatch_failed')
      return {
        inputSummary,
        output: await scrub(`Tool error: ${error instanceof Error ? error.message : String(error)}`),
        success: false,
      }
    }
  }
  return settle()
}
