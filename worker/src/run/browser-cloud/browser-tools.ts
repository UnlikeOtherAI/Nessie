import {
  agentBrowserLoginStatus,
  adoptHandedBackSession,
  browserTeamForChannel,
  ensureAgentBrowser,
  hasPendingPersonalBrowserAccess,
  loadActivePersonalBrowserAccessForRun,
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
  BROWSER_CLOSE_TOOL_ID,
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_LOGIN_REQUEST_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  BROWSER_TABS_TOOL_ID,
} from '@nessie/runtime'
import {
  ExecutorBrowserObserveArgumentsSchema,
  ExecutorBrowserOpenArgumentsSchema,
  type BrowserViewport,
} from '@nessie/schemas'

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
import { runTabs } from './browser-tool-tabs.js'
import { scheduleTabCapture } from './tab-capture.js'
import {
  asToolFailure,
  liveSession,
  mayUseSignedInBrowser,
  observeWithinGrantedOrigin,
  recordBrowserDisclosure,
  poolFor,
  requireGrantedOrigin,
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
    const activePersonalAccess = await loadActivePersonalBrowserAccessForRun(deps.prisma, {
      agentId: context.agentId,
      runId: context.run.id,
      threadId: context.run.threadId,
    })
    if (activePersonalAccess) {
      return {
        output: 'A private browser session is already active for this task. Do not request another sign-in. '
          + 'Use browser_observe, then browser_act within its approved origins to continue.',
        success: true,
      }
    }
    if (await hasPendingPersonalBrowserAccess(deps.prisma, {
      agentId: context.agentId,
      runId: context.run.id,
      threadId: context.run.threadId,
    })) {
      return {
        output: 'This task is waiting for its private browser grant. Do not open another browser; ask the person to complete or cancel the sign-in card.',
        success: false,
      }
    }
    // Which session: the plan's table, decided from the database for this
    // agent, this conversation and the person it is for — never from what the
    // model asked alone. A team agent never reaches a personal session.
    const facts = { ...context, tenantTeamId: context.actorContext.tenant.teamId }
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
      handedBackByUserId: string | null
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
      // the Personal Assistant. Reading it there meant that handing the browser
      // back after signing in — which writes a synthetic login, so
      // `loginCount > 0` forever after — locked the agent out of its own
      // browser in every conversation, not just on a schedule. The whole point
      // of the hand-over is that the agent picks the task back up.
      //
      // A personal session additionally has to be *that* person's turn.
      if (!mayUseSignedInBrowser({
        handedBackByUserId: browser.handedBackByUserId,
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
        handedBackByUserId: browser.handedBackByUserId,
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
    // The person just handed this browser back and it is still up: take it
    // over rather than opening another. Opening a second one is refused by the
    // one-live-session-per-browser rule anyway — which is how "the agent picks
    // the task back up" became "this agent's browser is already open in
    // another run" — and a cold start is the delay the hand-over exists to
    // avoid. Everything downstream is identical either way, so this only has
    // to produce the same two fields.
    const adopted = agentBrowser && agentBrowser.handedBackByUserId
      ? await adoptHandedBackSession(deps, {
        agentBrowserId: agentBrowser.id,
        agentId: context.agentId,
        encryptionSecret: capabilitySealSecret(),
        runId: context.run.id,
      })
      : null
    const opened = adopted ?? await openCloudBrowserSession(deps, {
      organizationId: context.channel.organizationId,
      runId: context.run.id,
      threadId: context.run.threadId,
      agentId: context.agentId,
      // A personal session may bill its person's own account only on their live
      // turn; a schedule never spends an individual's browser hours.
      requestedByUserId: choice.kind === 'personal' && context.run.interactive === true
        ? choice.userId
        : context.run.principalUserId ?? null,
      // A private session saves nothing in a team, but its account and settings
      // are still the conversation's team's: the same resolution as the others,
      // never the channel's own `teamId`, which in an assistant home is a
      // hidden system team.
      teamId: choice.kind === 'private'
        ? await browserTeamForChannel(facts.prisma, {
          channelId: context.channel.id,
          organizationId: context.channel.organizationId,
          selectedTeamId: facts.tenantTeamId,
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
      cdp = await acquireCdp(pool, opened.sessionId)
    } catch (error) {
      return abandon(`The browser could not be reached after opening: ${
        error instanceof Error ? error.message : String(error)}`)
    }
    if (!cdp) {
      return abandon('The browser could not be reached after opening.')
    }
    try {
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
    } catch (error) {
      return abandon(`That page could not be opened: ${
        error instanceof Error ? error.message : String(error)}`)
    }
    const observation = await observeBrowser(cdp)
    scheduleTabCapture(deps, opened.sessionId)
    return {
      output: untrustedBrowserData(renderObservation(observation)),
      success: true,
    }
  } catch (error) {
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
  const session = await liveSession(deps, context, BROWSER_OBSERVE_TOOL_ID, kind)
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
      BROWSER_OBSERVE_TOOL_ID,
      kind,
      session.sessionId,
      async (fresh) => {
        await requireGrantedOrigin(cdp, fresh.personalOrigins)
        const observation = await observeWithinGrantedOrigin(
          cdp,
          fresh.personalOrigins,
          () => observeBrowser(cdp, parsed.data),
        )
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
  const nodeId = typeof args.nodeId === 'number' ? args.nodeId : NaN
  if (!Number.isInteger(nodeId) || nodeId < 0) {
    return { output: 'browser_download needs a nodeId from browser_observe.', success: false }
  }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, BROWSER_DOWNLOAD_TOOL_ID, kind)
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
      BROWSER_DOWNLOAD_TOOL_ID,
      kind,
      session.sessionId,
      async (fresh) => {
        await requireGrantedOrigin(cdp, fresh.personalOrigins)
        return downloadFromBrowser(cdp, context, {
          allowedOrigins: fresh.personalOrigins ?? undefined,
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
  const settle = async (): Promise<AgenticToolResult> => {
    try {
      const outcome = deps ? await verb(deps, context, args) : unavailable
      return {
        inputSummary,
        output: truncateToolResult(outcome.output),
        success: outcome.success,
        // Parks the run on the card: decided after dispatch, because the card
        // has to exist before anybody can press it.
        ...(outcome.cardId ? { pendingInput: { cardId: outcome.cardId } } : {}),
      }
    } catch (error) {
      // An ambiguous outcome aborts the batch instead of becoming model input.
      if (isFatalToolExecutionError(error)) throw error
      return {
        inputSummary,
        output: `Tool error: ${error instanceof Error ? error.message : String(error)}`,
        success: false,
      }
    }
  }
  return settle()
}
