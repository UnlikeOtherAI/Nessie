import { createHash, randomBytes } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'

import type { CdpClient } from './cdp-client.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError } from './errors.js'
import { LIVE_SESSION_STATUSES } from './session-foundation.js'

/**
 * An owner's tabs in a shared live browser, by opaque handle
 * (docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md,
 * steps 4 and 5).
 *
 * Several owners — runs' agents, a person's direct use — ride one live
 * browser, and every connection to it sees every page. So which pages are an
 * owner's is Nessie's record, never the browser's: each owner keeps a map of
 * the targets it holds (`CloudBrowserSession.tabHandles`), a target is in at
 * most one owner's map, and a page one of its pages opened — a popup — joins
 * it. Listing, capture, attaching, navigating, closing and human control go
 * through this module, so an owner only ever reaches its own tabs.
 *
 * A model never sees or supplies a CDP target id: it gets a short handle per
 * tab. A saved tab keeps its handle (`AgentBrowserTab.handle`), so a restored
 * tab comes back under the handle the agent knew. A handle that is not in this
 * owner's map — another owner's, a closed tab's, an invented one — answers as
 * a missing tab.
 */

const HANDLE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

const handleOf = (bytes: Uint8Array): string =>
  `tab_${Array.from(bytes.subarray(0, 8), (byte) => HANDLE_ALPHABET[byte % HANDLE_ALPHABET.length]).join('')}`

export const newTabHandle = (): string => handleOf(randomBytes(8))

/**
 * The handle an adopted page gets. Derived rather than random, so two
 * connections of one owner adopting the same popup at once agree on it.
 */
const adoptedTabHandle = (sessionId: string, targetId: string): string =>
  handleOf(createHash('sha256').update(`${sessionId}:${targetId}`).digest())

const HANDLE_PATTERN = /^tab_[a-z0-9]{8}$/

/** An owner's target → handle map, keeping only well-formed entries. */
export const readTabHandles = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([targetId, handle]) =>
    typeof handle === 'string' && HANDLE_PATTERN.test(handle) ? [[targetId, handle]] : []))
}

export type LiveTab = { handle: string; selected: boolean; targetId: string; title: string; url: string }

type BrowserTarget = Awaited<ReturnType<CdpClient['targets']>>[number]

type TabsDatabase = Pick<PrismaClient, 'cloudBrowserSession' | '$transaction'> | Prisma.TransactionClient

const inTransaction = <T>(prisma: TabsDatabase, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  '$transaction' in prisma && typeof prisma.$transaction === 'function'
    ? (prisma as Pick<PrismaClient, '$transaction'>).$transaction(work)
    : work(prisma as Prisma.TransactionClient)

type Ownership = {
  browserId: string
  /** This owner's map. */
  handles: Record<string, string>
  /** Every target another live owner of the browser holds. */
  heldByOthers: Set<string>
  selectedTargetId: string | null
}

const loadOwnership = async (
  prisma: Pick<PrismaClient, 'cloudBrowserSession'> | Prisma.TransactionClient,
  sessionId: string,
): Promise<Ownership | null> => {
  const owner = await prisma.cloudBrowserSession.findUnique({
    where: { id: sessionId },
    select: { browserId: true, selectedTargetId: true, tabHandles: true },
  })
  if (!owner) return null
  const others = await prisma.cloudBrowserSession.findMany({
    where: { browserId: owner.browserId, id: { not: sessionId }, status: { in: [...LIVE_SESSION_STATUSES] } },
    select: { tabHandles: true },
  })
  return {
    browserId: owner.browserId,
    handles: readTabHandles(owner.tabHandles),
    heldByOthers: new Set(others.flatMap((row) => Object.keys(readTabHandles(row.tabHandles)))),
    selectedTargetId: owner.selectedTargetId,
  }
}

/**
 * The owner's map as the browser now stands: its own pages that are still
 * open, plus every page one of them opened that no other owner holds — to a
 * fixed point, so a popup's popup joins too. With `claimUnheld` (only the
 * browser's opener, on its first attach) a page no owner holds is its as well:
 * the page a new browser starts on.
 */
const reconcile = (
  sessionId: string,
  pages: ReadonlyArray<BrowserTarget>,
  ownership: Ownership,
  claimUnheld: boolean,
): Record<string, string> => {
  const open = new Set(pages.map((page) => page.targetId))
  const handles: Record<string, string> = {}
  for (const [targetId, handle] of Object.entries(ownership.handles)) {
    if (open.has(targetId)) handles[targetId] = handle
  }
  let grew = true
  while (grew) {
    grew = false
    for (const page of pages) {
      if (handles[page.targetId] || ownership.heldByOthers.has(page.targetId)) continue
      const opener = page.openerId
      if ((opener && handles[opener]) || (claimUnheld && !opener)) {
        handles[page.targetId] = adoptedTabHandle(sessionId, page.targetId)
        grew = true
      }
    }
  }
  return handles
}

const sameMap = (a: Record<string, string>, b: Record<string, string>): boolean =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([key, value]) => b[key] === value)

/**
 * Holding the browser row serializes every owner's change to who holds what.
 * The owner's own row is locked first, the order a verb under the control
 * lock and an owner's release take them in, so none of them can deadlock.
 */
const lockOwnerAndBrowser = async (tx: Prisma.TransactionClient, sessionId: string): Promise<string | null> => {
  const owners = await tx.$queryRaw<Array<{ browserId: string }>>(Prisma.sql`
    SELECT browser_id AS "browserId" FROM cloud_browser_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`)
  const browserId = owners[0]?.browserId
  if (!browserId) return null
  await tx.$queryRaw(Prisma.sql`SELECT id FROM cloud_browsers WHERE id = ${browserId}::uuid FOR UPDATE`)
  return browserId
}

/**
 * The owner's pages in this browser, in target order, each with its handle.
 * A popup of one of its pages joins it; a page of another owner never appears.
 * The map is written only when it changed, under the browser's lock.
 */
export const ownedPages = async (
  prisma: TabsDatabase,
  input: { cdp: Pick<CdpClient, 'targets'>; sessionId: string; claimUnheld?: boolean },
): Promise<{ pages: Array<BrowserTarget & { handle: string }>; selectedTargetId: string | null } | null> => {
  const targets = (await input.cdp.targets()).filter((target) => target.type === 'page')
  const read = await loadOwnership(prisma as Pick<PrismaClient, 'cloudBrowserSession'>, input.sessionId)
  if (!read) return null
  let handles = reconcile(input.sessionId, targets, read, input.claimUnheld === true)
  if (!sameMap(handles, read.handles)) {
    handles = await inTransaction(prisma, async (tx) => {
      if (!(await lockOwnerAndBrowser(tx, input.sessionId))) return {}
      const locked = await loadOwnership(tx, input.sessionId)
      if (!locked) return {}
      const next = reconcile(input.sessionId, targets, locked, input.claimUnheld === true)
      if (!sameMap(next, locked.handles)) {
        await tx.cloudBrowserSession.update({ where: { id: input.sessionId }, data: { tabHandles: next } })
      }
      return next
    })
  }
  return {
    pages: targets.flatMap((target) => {
      const handle = handles[target.targetId]
      return handle ? [{ ...target, handle }] : []
    }),
    selectedTargetId: read.selectedTargetId,
  }
}

/**
 * Add tabs this owner just opened — a restore, a new tab — to its map, and
 * optionally move the selection. A target another owner already holds is
 * never taken from it.
 */
export const recordTabHandles = async (
  prisma: TabsDatabase,
  input: {
    placed: ReadonlyArray<{ handle: string; targetId: string }>
    selectedTargetId?: string | null
    sessionId: string
  },
): Promise<void> => {
  await inTransaction(prisma, async (tx) => {
    if (!(await lockOwnerAndBrowser(tx, input.sessionId))) return
    const ownership = await loadOwnership(tx, input.sessionId)
    if (!ownership) return
    const handles = { ...ownership.handles }
    for (const tab of input.placed) {
      if (!ownership.heldByOthers.has(tab.targetId)) handles[tab.targetId] = tab.handle
    }
    const selected = input.selectedTargetId
    await tx.cloudBrowserSession.update({
      where: { id: input.sessionId },
      data: {
        tabHandles: handles,
        ...(selected === undefined || (selected !== null && !handles[selected]) ? {} : { selectedTargetId: selected }),
      },
    })
  })
}

/**
 * Open a new blank tab for this owner and hold it. The browser-wide create
 * is the one command an owner issues outside its own tabs, and its result is
 * the owner's at once.
 */
export const createOwnedTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string; url?: string; background?: boolean },
): Promise<{ handle: string; targetId: string }> => {
  const created = await input.cdp.call(
    'Target.createTarget',
    { url: input.url ?? 'about:blank', ...(input.background ? { background: true } : {}) },
    { sessionId: null },
  )
  const targetId = created.targetId
  if (typeof targetId !== 'string') throw new Error('The browser did not open a tab.')
  const handle = newTabHandle()
  await recordTabHandles(prisma, { placed: [{ handle, targetId }], sessionId: input.sessionId })
  // Never hand back a tab another owner holds: a new tab is the opener's.
  const held = await prisma.cloudBrowserSession.findUnique({
    where: { id: input.sessionId }, select: { tabHandles: true },
  })
  if (readTabHandles(held?.tabHandles)[targetId] !== handle) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.COMMAND_FAILED, 'The browser did not open a tab.')
  }
  return { handle, targetId }
}

/**
 * Attach a connection to this owner's tab: the one it last selected, else its
 * first, else a new blank one opened for it — never another owner's page. The
 * opener of a new browser passes `claimUnheld`, so the page the browser starts
 * on is its own rather than left nobody's. Returns the attached target.
 */
export const attachOwnedPage = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string; claimUnheld?: boolean; targetId?: string | null },
): Promise<string> => {
  const owned = await ownedPages(prisma, input)
  if (!owned) {
    throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.NO_SESSION, 'The browser session is no longer available.')
  }
  const wanted = input.targetId ?? owned.selectedTargetId
  const target = owned.pages.find((page) => page.targetId === wanted)?.targetId
    ?? owned.pages[0]?.targetId
    ?? (await createOwnedTab(prisma, input)).targetId
  await input.cdp.attachToPage(target)
  if (target !== owned.selectedTargetId) {
    await prisma.cloudBrowserSession.updateMany({ where: { id: input.sessionId }, data: { selectedTargetId: target } })
  }
  return target
}

/**
 * The owner's tabs, each with its handle. A popup of its own gets one now, a
 * closed tab's handle leaves its map, and another owner's tab never appears.
 */
export const liveTabs = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string },
): Promise<LiveTab[]> => {
  const owned = await ownedPages(prisma, input)
  if (!owned) return []
  const selected = input.cdp.pageTargetId?.() ?? owned.selectedTargetId
  return owned.pages.map((page) => ({
    handle: page.handle,
    selected: page.targetId === selected,
    targetId: page.targetId,
    title: page.title,
    url: page.url,
  }))
}

const select = async (prisma: TabsDatabase, input: { cdp: CdpClient; sessionId: string; tab: LiveTab }) => {
  // Brought to the front as well as attached: the owner's next verbs drive
  // it, and a reconnecting connection attaches to it (`selectedTargetId`).
  await input.cdp.activatePage(input.tab.targetId)
  await prisma.cloudBrowserSession.update({
    where: { id: input.sessionId },
    data: { selectedTargetId: input.tab.targetId },
  })
  return { ...input.tab, selected: true }
}

/** Make one of the owner's tabs the one its verbs drive. Null when the handle is not its own. */
export const selectLiveTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; handle: string; sessionId: string },
): Promise<LiveTab | null> => {
  const tab = (await liveTabs(prisma, input)).find((row) => row.handle === input.handle)
  return tab ? select(prisma, { ...input, tab }) : null
}

/**
 * Switch to one of the owner's tabs by target id — the person's tab strip.
 * False when the target is not the owner's: another owner's tab is not there.
 */
export const selectOwnedTarget = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string; targetId: string },
): Promise<boolean> => {
  const tab = (await liveTabs(prisma, input)).find((row) => row.targetId === input.targetId)
  if (!tab) return false
  await select(prisma, { ...input, tab })
  return true
}

/** A new blank tab, selected. Its address comes from the owner's next navigation. */
export const openLiveTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string },
): Promise<LiveTab> => {
  const { handle, targetId } = await createOwnedTab(prisma, input)
  return select(prisma, {
    ...input,
    tab: { handle, selected: false, targetId, title: '', url: 'about:blank' },
  })
}

/**
 * Close one of the owner's tabs. Its last tab is never closed here — an
 * owner with no page has nothing to attach to; `browser_close` ends its use.
 * Closing the selected tab selects the first one left.
 */
export const closeLiveTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; handle: string; sessionId: string },
): Promise<
  | { closed: LiveTab; selected: LiveTab | null; status: 'closed' }
  | { status: 'last' | 'missing' }
> => {
  const tabs = await liveTabs(prisma, input)
  const tab = tabs.find((row) => row.handle === input.handle)
  if (!tab) return { status: 'missing' }
  const rest = tabs.filter((row) => row.targetId !== tab.targetId)
  if (rest.length === 0) return { status: 'last' }
  // Move off the tab first: the attached page session dies with its target.
  const selected = tab.selected ? await select(prisma, { ...input, tab: rest[0]! }) : null
  await input.cdp.call('Target.closeTarget', { targetId: tab.targetId }, { sessionId: null })
  await inTransaction(prisma, async (tx) => {
    if (!(await lockOwnerAndBrowser(tx, input.sessionId))) return
    const fresh = await tx.cloudBrowserSession.findUnique({
      where: { id: input.sessionId }, select: { tabHandles: true },
    })
    const handles = readTabHandles(fresh?.tabHandles)
    delete handles[tab.targetId]
    await tx.cloudBrowserSession.update({ where: { id: input.sessionId }, data: { tabHandles: handles } })
  })
  return { closed: tab, selected, status: 'closed' }
}

/**
 * Close every tab an owner holds, as it leaves a browser others still use.
 * Best effort: a tab already gone is not an error.
 */
export const closeOwnedTabs = async (
  prisma: TabsDatabase,
  input: { cdp: Pick<CdpClient, 'call' | 'targets'>; sessionId: string },
): Promise<void> => {
  const owned = await ownedPages(prisma, input)
  for (const page of owned?.pages ?? []) {
    await input.cdp.call('Target.closeTarget', { targetId: page.targetId }, { sessionId: null }).catch(() => undefined)
  }
}
