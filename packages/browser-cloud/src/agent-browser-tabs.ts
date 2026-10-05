import { Prisma, type PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { connectCdp, type CdpClient } from './cdp-client.js'
import { loadSecureEntryScrub } from './secure-entry.js'
import { loadSessionCapability } from './session-capability.js'
import { newTabHandle, ownedPages } from './tab-handles.js'

/**
 * The tabs an agent left in a session.
 *
 * A Browserbase session is gone the moment it is released, and with it every
 * page it had open. What a person opening the chat's Browser panel wants is
 * not "nothing to watch" but where the browser left off — what it was on,
 * what that looked like — and what a resume needs is the addresses to go
 * back to. Both come from here: a set of rows per owner and session,
 * rewritten on every capture, so it is always the latest state and never a
 * history. The owner is the agent of the live session that was captured, or
 * the person whose direct session it was; in one session each owner has its
 * own set and never reads another's.
 */

/** Whose tabs: an agent's, or a person's direct use. */
export type TabOwner = { agentId: string } | { userId: string }

const ownerWhere = (owner: TabOwner): { ownerAgentId: string } | { ownerUserId: string } =>
  'agentId' in owner ? { ownerAgentId: owner.agentId } : { ownerUserId: owner.userId }

/** The owner of a live session's tabs: its agent, or the person of a direct session. */
export const sessionTabOwner = (
  session: { agentId: string | null; requestedByUserId: string | null },
): TabOwner | null =>
  session.agentId ? { agentId: session.agentId }
    : session.requestedByUserId ? { userId: session.requestedByUserId } : null

/** `Uint8Array<ArrayBuffer>` because that is the exact shape Prisma's `Bytes` takes. */
export type ScreenshotBytes = Uint8Array<ArrayBuffer>

export type CapturedTab = {
  position: number
  url: string
  title: string
  screenshot: ScreenshotBytes | null
  screenshotMime: string | null
  /** The live target it was captured from, when it came from a live browser. */
  targetId?: string
  /** Its opaque handle (`tab-handles.ts`); a fresh one is given when absent. */
  handle?: string | null
}

export type AgentBrowserTabRecord = {
  id: string
  /** The handle the tab comes back under when the browser is opened again. */
  handle: string
  position: number
  url: string
  title: string
  capturedAt: string | null
  /** The screenshot inline, small enough for that to be the sensible transport. */
  screenshotDataUrl: string | null
}

/**
 * No more than this many tabs are kept. A browser with more has a runaway
 * agent behind it, and the panel that shows them fits about this many.
 */
export const AGENT_BROWSER_TAB_LIMIT = 12

/**
 * The capture is a picture, not a record: the page's viewport as a JPEG at
 * reduced quality, which on a typical page lands around 40–120 KB. Above the
 * cap the tab keeps its address and title and loses only the picture.
 */
export const SCREENSHOT_MAX_BYTES = 400_000

/**
 * The whole of a capture — dial, attach, every page — must fit in this,
 * because a capture stands in front of things that matter more: the agent's
 * next verb, and the release that stops the billing.
 */
export const CAPTURE_TIMEOUT_MS = 10_000

const SCREENSHOT_MIME = 'image/jpeg'

/** Chrome's start page and a blank tab say nothing worth keeping. */
const isNoisePage = (url: string): boolean =>
  url === '' || url === 'about:blank' || url.startsWith('chrome://')

const base64ToBytes = (data: string): ScreenshotBytes =>
  Uint8Array.from(Buffer.from(data, 'base64'))

const withTimeout = <T>(work: Promise<T>, timeoutMs: number): Promise<T | null> =>
  Promise.race([
    work,
    new Promise<null>((resolve) => { setTimeout(() => resolve(null), timeoutMs).unref?.() }),
  ])

/**
 * The same capture for a tab in front and one behind it. Measured against
 * Browserbase (docs/testing/personal-browser-provider-proof.md, 2026-10-02):
 * a background tab paints and captures normally, while `fromSurface: false`
 * returned nothing within fifteen seconds — long enough to spend the whole
 * capture's budget and save no tabs at all.
 */
const screenshotOf = async (
  cdp: CdpClient,
  sessionId: string,
): Promise<ScreenshotBytes | null> => {
  for (const quality of [55, 30]) {
    const shot = await cdp.call(
      'Page.captureScreenshot',
      { format: 'jpeg', quality, optimizeForSpeed: true },
      { sessionId },
    )
    if (typeof shot.data !== 'string') return null
    const bytes = base64ToBytes(shot.data)
    if (bytes.byteLength <= SCREENSHOT_MAX_BYTES) return bytes
  }
  return null
}

/**
 * The given pages — one owner's (`ownedPages`), never the whole browser's —
 * in order, each with a screenshot when one could be taken.
 *
 * Each page is attached to for the capture and detached again: the client's
 * own attachment is the page the owner drives, and this must not disturb it.
 * A page whose capture fails keeps its address — a picture is a nicety, the
 * address is what a resume is built from.
 */
export const snapshotBrowserTabs = async (
  cdp: CdpClient,
  owned: ReadonlyArray<{ targetId: string; title: string; url: string; handle?: string }>,
  options: { withScreenshots?: boolean } = {},
): Promise<CapturedTab[]> => {
  const pages = owned
    .filter((target) => !isNoisePage(target.url))
    .slice(0, AGENT_BROWSER_TAB_LIMIT)
  const tabs: CapturedTab[] = []
  for (const [position, page] of pages.entries()) {
    let screenshot: ScreenshotBytes | null = null
    if (options.withScreenshots !== false) {
      try {
        const attached = await cdp.call(
          'Target.attachToTarget',
          { targetId: page.targetId, flatten: true },
          { sessionId: null },
        )
        const sessionId = attached.sessionId
        if (typeof sessionId === 'string') {
          try {
            screenshot = await screenshotOf(cdp, sessionId)
          } finally {
            await cdp
              .call('Target.detachFromTarget', { sessionId }, { sessionId: null })
              .catch(() => undefined)
          }
        }
      } catch {
        screenshot = null
      }
    }
    tabs.push({
      position,
      url: page.url,
      title: page.title,
      screenshot,
      screenshotMime: screenshot ? SCREENSHOT_MIME : null,
      targetId: page.targetId,
      handle: page.handle ?? null,
    })
  }
  return tabs
}

/**
 * Replace the owner's stored tabs in this session with this set. A set, not a
 * merge: the rows describe the browser as it is now, and a tab the agent
 * closed must not linger as one it still has. Another owner's tabs in the
 * same session are never touched.
 *
 * Under a per-owner advisory lock, because captures overlap: a capture that
 * outran its timeout is still writing when the next verb's capture starts,
 * a hand-back can land beside a release, and delete-all-then-insert under a
 * unique index turns that into an aborted transaction — or an older picture
 * committing after a newer one.
 */
export const persistAgentBrowserTabs = async (
  prisma: Pick<PrismaClient, '$transaction'>,
  input: { organizationId: string; agentBrowserId: string; owner: TabOwner; tabs: CapturedTab[]; now?: Date },
): Promise<void> => {
  const now = input.now ?? new Date()
  const owner = ownerWhere(input.owner)
  const lockKey = `agent-browser-tabs:${input.agentBrowserId}:${'agentId' in input.owner ? input.owner.agentId : input.owner.userId}`
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`)
    await tx.agentBrowserTab.deleteMany({ where: { agentBrowserId: input.agentBrowserId, ...owner } })
    if (input.tabs.length === 0) return
    await tx.agentBrowserTab.createMany({
      data: input.tabs.map((tab) => ({
        organizationId: input.organizationId,
        agentBrowserId: input.agentBrowserId,
        ...owner,
        position: tab.position,
        url: tab.url,
        title: tab.title,
        handle: tab.handle ?? newTabHandle(),
        screenshot: tab.screenshot,
        screenshotMime: tab.screenshotMime,
        // The row was seen now whether or not its picture came out; "seen"
        // is about the address, and a tab over the byte cap still has one.
        capturedAt: now,
      })),
    })
  })
}

/** The owner's own tabs in one session — never another owner's. */
export const listAgentBrowserTabs = async (
  prisma: Pick<PrismaClient, 'agentBrowserTab'>,
  input: { organizationId: string; agentBrowserId: string; owner: TabOwner },
): Promise<AgentBrowserTabRecord[]> => {
  const rows = await prisma.agentBrowserTab.findMany({
    where: {
      organizationId: input.organizationId,
      agentBrowserId: input.agentBrowserId,
      ...ownerWhere(input.owner),
    },
    orderBy: { position: 'asc' },
    select: {
      id: true,
      handle: true,
      position: true,
      url: true,
      title: true,
      capturedAt: true,
      screenshot: true,
      screenshotMime: true,
    },
  })
  return rows.map((row) => ({
    id: row.id,
    handle: row.handle,
    position: row.position,
    url: row.url,
    title: row.title,
    capturedAt: row.capturedAt?.toISOString() ?? null,
    screenshotDataUrl:
      row.screenshot && row.screenshotMime
        ? `data:${row.screenshotMime};base64,${Buffer.from(row.screenshot).toString('base64')}`
        : null,
  }))
}

/**
 * Put an owner's tabs back the way it left them.
 *
 * The first stored tab goes into the page the client is attached to — the
 * owner's own (`attachOwnedPage`), the one its verbs drive, which is why
 * position 0 is that page — and every other tab opens behind it, each
 * reported through `placed` so the owner holds it. Navigation is not awaited to completion: a page
 * that is slow to load must not hold the resume, and the live view shows it
 * loading.
 */
export const restoreBrowserTabs = async (
  cdp: CdpClient,
  tabs: ReadonlyArray<{ url: string }>,
  /** Told where each tab landed, so its handle can follow it (`recordTabHandles`). */
  placed?: (index: number, targetId: string) => void,
  beforeNavigate?: () => Promise<void>,
): Promise<number> => {
  const [first, ...rest] = tabs
  if (!first) return 0
  await beforeNavigate?.()
  await cdp.call('Page.navigate', { url: first.url })
  const firstTarget = cdp.pageTargetId?.()
  if (firstTarget) placed?.(0, firstTarget)
  let restored = 1
  for (const [index, tab] of rest.entries()) {
    try {
      const created = await cdp.call(
        'Target.createTarget',
        { url: beforeNavigate ? 'about:blank' : tab.url, background: true },
        { sessionId: null },
      )
      if (typeof created.targetId === 'string') {
        if (beforeNavigate) {
          await cdp.attachToPage(created.targetId)
          await beforeNavigate()
          await cdp.call('Page.navigate', { url: tab.url })
        }
        placed?.(index + 1, created.targetId)
      }
      restored += 1
    } catch {
      // One unreachable address must not cost the rest of the browser.
    }
  }
  if (beforeNavigate && firstTarget) {
    await cdp.attachToPage(firstTarget)
    await beforeNavigate()
  }
  return restored
}

/**
 * Capture an owner's tabs into its store, as its own, over a socket the
 * caller already holds. Bounded and never throws — see `CAPTURE_TIMEOUT_MS`.
 * A private session has no store and nothing to capture into.
 *
 * Only the owner's pages are captured (`ownedPages`): the browser is shared,
 * and every other owner's tabs stay theirs.
 *
 * A saved address and title pass the session's secure-entry scrub first: a
 * page that put an entered password in its address (a form sent by GET) would
 * otherwise keep it in this table, and a later browser — whose session holds
 * no entry to scrub by — would open it straight back into a model's view. A
 * scrub that cannot be read saves nothing.
 */
export const captureSessionTabs = async (
  prisma: Pick<PrismaClient, 'browserSecretFill' | 'cloudBrowserSession' | '$transaction'>,
  input: {
    sessionId: string
    cdp: CdpClient
    /** Needed only when the session holds a secure entry; without it such a capture saves nothing. */
    encryptionSecret: EncryptionKeyRingInput | undefined
    withScreenshots?: boolean
  },
): Promise<boolean> => {
  const session = await prisma.cloudBrowserSession.findUnique({
    where: { id: input.sessionId },
    select: {
      organizationId: true, agentId: true, requestedByUserId: true,
      browser: { select: { agentBrowserId: true } },
    },
  })
  const owner = session && sessionTabOwner(session)
  const agentBrowserId = session?.browser.agentBrowserId
  if (!session || !agentBrowserId || !owner) return false
  const { organizationId } = session
  try {
    const captured = await withTimeout((async () => {
      const owned = await ownedPages(prisma, { cdp: input.cdp, sessionId: input.sessionId })
      return owned ? snapshotBrowserTabs(input.cdp, owned.pages, { withScreenshots: input.withScreenshots }) : null
    })(), CAPTURE_TIMEOUT_MS)
    if (captured === null) return false
    const scrub = await loadSecureEntryScrub(prisma, {
      encryptionSecret: input.encryptionSecret,
      sessionIds: [input.sessionId],
    })
    // Each tab keeps the handle the owner knew it by.
    await persistAgentBrowserTabs(prisma, {
      organizationId,
      agentBrowserId,
      owner,
      tabs: captured.map((tab) => ({ ...tab, title: scrub(tab.title), url: scrub(tab.url) })),
    })
    return true
  } catch {
    return false
  }
}

/**
 * Capture over a socket of our own, for a session nobody is driving.
 *
 * A run's session is captured over its worker's socket (`session-pool.ts`
 * says why a second connection is not an option there). A resumed session has
 * no worker, so this dials the connect URL, takes the pictures, and hangs up
 * — the dial and the attach inside the same bound as the pictures, because a
 * hung dial in front of a release would keep the browser billing.
 */
export const captureTabsAtConnectUrl = async (
  prisma: Pick<PrismaClient, 'browserSecretFill' | 'cloudBrowserSession' | '$transaction'>,
  input: {
    sessionId: string
    connectUrl: string
    encryptionSecret: EncryptionKeyRingInput
    connect?: (connectUrl: string) => Promise<CdpClient>
  },
): Promise<boolean> => {
  let cdp: CdpClient | null = null
  try {
    const captured = await withTimeout((async () => {
      cdp = await (input.connect ?? connectCdp)(input.connectUrl)
      // No page attach: the capture attaches to each of the owner's pages in
      // turn, and a default attach would land on whichever page is first.
      return captureSessionTabs(prisma, {
        cdp, encryptionSecret: input.encryptionSecret, sessionId: input.sessionId,
      })
    })(), CAPTURE_TIMEOUT_MS)
    return captured === true
  } catch {
    return false
  } finally {
    // `cdp` is assigned inside the raced closure; the cast is for the checker,
    // which cannot see past the IIFE.
    ;(cdp as CdpClient | null)?.close()
  }
}

/**
 * The same, for a session whose capability is still on its row — used when
 * a person hands the controls back, which is "I'm done" on a resumed session.
 */
export const captureUndrivenSessionTabs = async (
  prisma: Pick<PrismaClient, 'browserSecretFill' | 'cloudBrowserSession' | '$transaction'>,
  input: {
    sessionId: string
    encryptionSecret: EncryptionKeyRingInput
    connect?: (connectUrl: string) => Promise<CdpClient>
  },
): Promise<boolean> => {
  if (!input.encryptionSecret) {
    // Silent skipping here would look, from the panel, like a browser that
    // never saves — so the misconfiguration is named where an operator reads.
    console.warn('[browser-cloud] no at-rest key ring configured; a resumed session’s tabs cannot be captured')
    return false
  }
  const capability = await loadSessionCapability(prisma, {
    sessionId: input.sessionId,
    encryptionSecret: input.encryptionSecret,
  })
  if (!capability) return false
  return captureTabsAtConnectUrl(prisma, {
    sessionId: input.sessionId,
    connectUrl: capability.connectUrl,
    encryptionSecret: input.encryptionSecret,
    connect: input.connect,
  })
}
