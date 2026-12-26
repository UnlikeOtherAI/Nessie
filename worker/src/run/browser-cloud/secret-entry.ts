import {
  deleteSecureEntry,
  enterSecureValue,
  findSecureEntry,
  inspectSecureField,
  isPrivateBrowserHome,
  LIVE_SESSION_STATUSES,
  liveTabs,
  markSessionAuthenticated,
  originOf,
  recordAgentBrowserLogin,
  recordSecureEntryFailure,
  SECURE_ENTRY_TTL_MS,
  selectLiveTab,
  takeSecureEntryForFill,
  topLevelDocument,
  type CdpClient,
  type CloudBrowserDeps,
} from '@nessie/browser-cloud'
import type { Prisma } from '@prisma/client'
import { BrowserTabHandleSchema, type AgentCardSpec } from '@nessie/schemas'

import { postAgentCard } from '../pa-tools/agent-card-post.js'
import {
  asToolFailure,
  liveSession,
  poolFor,
  recordBrowserDisclosure,
  withLockedLiveSession,
  type BrowserToolContext,
  type BrowserToolOutcome,
} from './browser-tool-access.js'
import { requestedSessionKind } from './browser-session-target.js'
import { acquireCdp, originGateFor, writeOriginGate } from './session-pool.js'
import { hasBrowserElement, resolveBrowserElement, invalidateCommonBrowserReferences } from './observed-references.js'

/**
 * Secure entry into a page: `browser_secret_request` asks the person for the
 * password a page wants, on a card whose masked field the model never reads;
 * `browser_secret_fill` has the worker type what they sent into that page by
 * fill id (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md →
 * "Secure entry into a page").
 *
 * What a node is, which document it is in and which site the tab is on are
 * read from the browser by the worker — the DOM agent, never an accessibility
 * role and never page script — so the card can only name a password field the
 * browser is really on, and the value can only go into one on that same site.
 * The value is opened in exactly one place here, immediately before one
 * `Input.insertText`; the scrub (`secure-entry-output.ts`) is the only other.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu

const LOST: BrowserToolOutcome = {
  output: 'The browser connection was lost. Open a new browser to continue.',
  success: false,
}

/** `tab`, when given, is a handle; undefined is the selected tab. */
const tabOf = (args: Record<string, unknown>): { ok: true; tab: string | null } | { ok: false } => {
  if (args.tab === undefined) return { ok: true, tab: null }
  const parsed = BrowserTabHandleSchema.safeParse(args.tab)
  return parsed.success ? { ok: true, tab: parsed.data } : { ok: false }
}

const hostOf = (origin: string | null): string => {
  if (!origin) return 'a page with no site'
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/** Act on the named tab, selecting it when it is not the one the verbs drive; false when it is not this owner's. */
const onTab = async (
  tx: Prisma.TransactionClient,
  input: { cdp: CdpClient; sessionId: string; tab: string | null },
): Promise<boolean> => {
  if (!input.tab) return true
  const listed = (await liveTabs(tx, input)).find((row) => row.handle === input.tab)
  if (!listed) return false
  if (!listed.selected) await selectLiveTab(tx, { cdp: input.cdp, handle: listed.handle, sessionId: input.sessionId })
  return true
}

const missingTab = (tab: string | null): BrowserToolOutcome => ({
  output: `No tab ${tab} in your browser. Call browser_control tabs.list for your tabs.`,
  success: false,
})

/** The field must be a password input whose document is on the page's own site. */
const checkField = async (
  cdp: CdpClient,
  input: { nodeId: number; origin: string },
): Promise<{ ok: true } | { ok: false; output: string }> => {
  const field = await inspectSecureField(cdp, input.nodeId)
  if (field.kind === 'missing') {
    return {
      ok: false,
      output: 'That element is not in this page’s own document: it is gone, or inside a frame from another site. '
        + 'Observe the page again and use the password field’s ref.',
    }
  }
  if (field.kind === 'not_password') {
    return { ok: false, output: 'Only a password field takes a secure entry. For anything else ask for a sign-in.' }
  }
  if (originOf(field.documentUrl) !== input.origin) {
    return { ok: false, output: 'That password field is inside a frame from another site, so it cannot take a secure entry.' }
  }
  return { ok: true }
}

/** The session's store and whose personal browser it is; null store is a throwaway browser. */
const sessionStore = async (tx: Prisma.TransactionClient, sessionId: string) => {
  const row = await tx.cloudBrowserSession.findUnique({
    where: { id: sessionId },
    select: {
      sessionKind: true,
      browser: { select: { agentBrowserId: true, agentBrowser: { select: { principalUserId: true } } } },
    },
  })
  return {
    agentBrowserId: row?.browser.agentBrowserId ?? null,
    kind: row?.sessionKind ?? 'private',
    principalUserId: row?.browser.agentBrowser?.principalUserId ?? null,
  }
}

/**
 * A password is one person's, and the card goes to them alone: their personal
 * browser, or the team browser only in their private conversation with this
 * agent — never a shared room, where the page and its prompt are everyone's.
 */
const answererRefusal = async (
  tx: Prisma.TransactionClient,
  context: BrowserToolContext,
  input: { requesterId: string; store: Awaited<ReturnType<typeof sessionStore>> },
): Promise<BrowserToolOutcome | null> => {
  const { store } = input
  if (!store.agentBrowserId) {
    return {
      output: 'A throwaway browser keeps no sign-in, so it takes no secure entry. Open the page in the personal or team browser.',
      success: false,
    }
  }
  if (store.kind === 'personal' && store.principalUserId !== input.requesterId) {
    return { output: 'This is somebody else’s personal browser; only they can type its password.', success: false }
  }
  if (store.kind === 'team' && !(await isPrivateBrowserHome(tx, {
    agentId: context.agentId,
    organizationId: context.channel.organizationId,
    threadId: context.run.threadId,
    userId: input.requesterId,
  }))) {
    return {
      output: 'This is the team browser in a shared conversation. A password belongs to one person, so ask for it '
        + 'only in their private conversation with you, or ask for a sign-in with browser_login_request.',
      success: false,
    }
  }
  return null
}

/** `browser_secret_request`: check the field, post the server-written card, and park the run on it. */
export const runSecretRequest = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const label = typeof args.label === 'string' ? args.label.trim() : ''
  const tab = tabOf(args)
  if (!hasBrowserElement(args) || !label || label.length > 80 || !tab.ok) {
    return {
      output: 'browser_secret_request needs the password field’s ref from browser_control tab.snapshot and a label of at '
        + 'most 80 characters; tab, when given, is a handle from browser_control tabs.list.',
      success: false,
    }
  }
  const runContext = context.runContext
  if (!runContext) return { output: 'Unable to resolve the current conversation.', success: false }
  // The person who types it is the one asking now: a live turn, never a schedule.
  const requesterId = context.run.interactive === true ? context.run.originatingUserId ?? null : null
  if (!requesterId) {
    return {
      output: 'Nobody is here to type a password: this run was not started by a person in this conversation. '
        + 'Ask for a sign-in with browser_login_request when they are back.',
      success: false,
    }
  }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, kind)
  if (!session.ok) return session.result
  try {
    const cdp = await acquireCdp(poolFor(deps), session.sessionId)
    if (!cdp) return LOST
    const asked = await withLockedLiveSession(deps, context, kind, session.sessionId, async (fresh, tx) => {
      const store = await sessionStore(tx, fresh.sessionId)
      const refusal = await answererRefusal(tx, context, { requesterId, store })
      if (refusal) return refusal
      if (args.ref === undefined && !(await onTab(tx, { cdp, sessionId: fresh.sessionId, tab: tab.tab }))) {
        return missingTab(tab.tab)
      }
      const nodeId = await resolveBrowserElement(tx, { cdp, sessionId: fresh.sessionId, args })
      const page = await topLevelDocument(cdp)
      const origin = page ? originOf(page.url) : null
      if (!origin?.startsWith('https://')) {
        return { output: 'A secure entry goes only into an https page, and this tab is not on one.', success: false }
      }
      const field = await checkField(cdp, { nodeId, origin })
      if (!field.ok) return { output: field.output, success: false }
      return { agentBrowserId: store.agentBrowserId as string, origin }
    })
    if ('output' in asked) return asked
    // Posted outside the session lock; the browser stays open, so a person who
    // answers inside its lifetime finds the page where it was.
    const host = new URL(asked.origin).host
    const card: AgentCardSpec = {
      schemaVersion: 1,
      title: `Password for ${host}`,
      blocks: [{
        type: 'secret',
        key: 'password',
        label,
        destination: { kind: 'browser_field', agentBrowserId: asked.agentBrowserId, origin: asked.origin },
      }],
      actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true }],
    }
    const created = await postAgentCard(context, runContext, {
      wait: true,
      card,
      expiresAt: new Date(Date.now() + SECURE_ENTRY_TTL_MS),
      respondentUserIds: [requesterId],
    })
    return {
      cardId: created.cardId,
      output: `Asked for the password on ${host}. Waiting for them to type it on the card. When you continue `
        + 'you are given a fill id: observe the page again and call browser_secret_fill with it and the password '
        + 'field’s ref. You never receive the password.',
      success: true,
    }
  } catch (error) {
    return asToolFailure(error, false)
  }
}

const NO_ENTRY: BrowserToolOutcome = {
  output: 'No secure entry with that fill id is waiting for you. It may have expired or been used up; ask again '
    + 'with browser_secret_request.',
  success: false,
}

/** A check failed before anything was entered: counted, and the third burns the entry. */
const failedCheck = async (deps: CloudBrowserDeps, fillId: string, output: string): Promise<BrowserToolOutcome> => {
  const burned = await recordSecureEntryFailure(deps.prisma, fillId)
  return {
    output: burned
      ? `${output} That was the third failed attempt, so the entry is gone; ask again with browser_secret_request.`
      : `${output} Nothing was entered.`,
    success: false,
  }
}

const sessionIsLive = async (tx: Prisma.TransactionClient, sessionId: string | null): Promise<boolean> =>
  sessionId !== null && await tx.cloudBrowserSession.count({
    where: { id: sessionId, status: { in: [...LIVE_SESSION_STATUSES] } },
  }) > 0

/** `browser_secret_fill`: check the entry, the site and the field, then type the value once. */
export const runSecretFill = async (
  deps: CloudBrowserDeps,
  context: BrowserToolContext,
  args: Record<string, unknown>,
): Promise<BrowserToolOutcome> => {
  const fillId = typeof args.fillId === 'string' && UUID_PATTERN.test(args.fillId) ? args.fillId : null
  const tab = tabOf(args)
  if (!fillId || !hasBrowserElement(args) || !tab.ok) {
    return {
      output: 'browser_secret_fill needs the fill id you were given and the password field’s ref from '
        + 'browser_control tab.snapshot; tab, when given, is a handle from browser_control tabs.list.',
      success: false,
    }
  }
  const encryptionSecret = deps.encryptionSecret
  if (!encryptionSecret) return { output: 'This deployment cannot open a secure entry.', success: false }
  const kind = requestedSessionKind(args)
  const session = await liveSession(deps, context, kind)
  if (!session.ok) return session.result
  // From the claim on, the value may be in the page: a failure then has an unknown outcome.
  let claimed = false
  try {
    const cdp = await acquireCdp(poolFor(deps), session.sessionId)
    if (!cdp) return LOST
    const confirmRef: { fn?: () => void } = {}
    const outcome = await withLockedLiveSession(deps, context, kind, session.sessionId, async (fresh, tx) => {
      const entry = await findSecureEntry(tx, { fillId, organizationId: context.channel.organizationId })
      // Another agent's entry answers as none: its id says nothing to this one.
      if (!entry || entry.agentId !== context.agentId) return NO_ENTRY
      if (entry.consumedAt) {
        // On sight: an entry whose browser session has ended is kept for nothing.
        if (!(await sessionIsLive(tx, entry.consumedSessionId))) await deleteSecureEntry(deps.prisma, entry.id)
        return { output: 'That secure entry was already used, once, as it can only be.', success: false }
      }
      if (entry.expiresAt.getTime() <= Date.now()) {
        await deleteSecureEntry(deps.prisma, entry.id)
        return { output: 'That secure entry expired. Ask again with browser_secret_request.', success: false }
      }
      const store = await sessionStore(tx, fresh.sessionId)
      if (store.agentBrowserId !== entry.agentBrowserId) {
        return failedCheck(deps, entry.id, 'That secure entry was asked for in another browser; use the session it was asked in.')
      }
      if (args.ref === undefined && !(await onTab(tx, { cdp, sessionId: fresh.sessionId, tab: tab.tab }))) {
        return missingTab(tab.tab)
      }
      const nodeId = await resolveBrowserElement(tx, { cdp, sessionId: fresh.sessionId, args })
      const page = await topLevelDocument(cdp)
      const origin = page ? originOf(page.url) : null
      if (!page || origin !== entry.origin) {
        return failedCheck(
          deps,
          entry.id,
          `This tab is on ${hostOf(origin)}, not ${hostOf(entry.origin)}. A secure entry goes only to the site it `
            + 'was asked for: go back to that page and observe it.',
        )
      }
      const field = await checkField(cdp, { nodeId, origin: entry.origin })
      if (!field.ok) return failedCheck(deps, entry.id, field.output)
      const value = await takeSecureEntryForFill(deps.prisma, {
        encryptionSecret,
        fillId: entry.id,
        loaderId: page.loaderId,
        sessionId: fresh.sessionId,
      })
      if (value === null) return NO_ENTRY
      claimed = true
      // A password entry marks the browser session as carrying authenticated state,
      // stamps the origin gate and disclosure basis, and records a personal login.
      if (store.kind === 'personal' && entry.requestedByUserId) {
        await recordAgentBrowserLogin(tx, {
          agentBrowserId: entry.agentBrowserId,
          organizationId: context.channel.organizationId,
          serviceHint: hostOf(entry.origin),
          userId: entry.requestedByUserId,
        })
      }
      await markSessionAuthenticated(tx, fresh.sessionId)
      const gate = await originGateFor({ ...poolFor(deps), prisma: tx }, fresh.sessionId) ?? {
        authenticatedOrigins: new Set<string>(),
        currentUrl: entry.origin,
        touchedAuthenticated: true,
      }
      gate.authenticatedOrigins.add(entry.origin)
      gate.touchedAuthenticated = true
      gate.currentUrl = entry.origin
      confirmRef.fn = await writeOriginGate({ ...poolFor(deps), prisma: tx }, fresh.sessionId, gate)
      const sharedTeamId = store.kind === 'team' ? (context.actorContext.tenant.teamId ?? null) : null
      recordBrowserDisclosure(context, store.principalUserId, sharedTeamId)
      invalidateCommonBrowserReferences(cdp)
      await enterSecureValue(cdp, nodeId, value)
      return { output: `Entered into the password field on ${hostOf(entry.origin)}.`, success: true }
    })
    confirmRef.fn?.()
    return outcome
  } catch (error) {
    return asToolFailure(error, claimed)
  }
}
