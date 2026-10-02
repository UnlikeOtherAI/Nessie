import { randomBytes } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'

import type { CdpClient } from './cdp-client.js'

/**
 * The agent's tabs by opaque handle (`browser_tabs`;
 * docs/plans/2026-10-01-personal-browser-grants-and-shared-profile.md, step 5).
 *
 * A model never sees or supplies a CDP target id: it gets a short handle per
 * tab, from the live session's own map (`CloudBrowserSession.tabHandles`). A
 * saved tab keeps its handle (`AgentBrowserTab.handle`), so a restored tab
 * comes back under the handle the agent knew. A handle that is not in this
 * session's map — another owner's, a closed tab's, an invented one — answers
 * as a missing tab.
 *
 * While owners take turns on a session's one live browser, every page of the
 * live browser is its owner's own: it was opened from that owner's tabs, and a
 * popup belongs to whoever's page opened it.
 */

const HANDLE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

export const newTabHandle = (): string =>
  `tab_${Array.from(randomBytes(8), (byte) => HANDLE_ALPHABET[byte % HANDLE_ALPHABET.length]).join('')}`

const HANDLE_PATTERN = /^tab_[a-z0-9]{8}$/

/** The session's target → handle map, keeping only well-formed entries. */
export const readTabHandles = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([targetId, handle]) =>
    typeof handle === 'string' && HANDLE_PATTERN.test(handle) ? [[targetId, handle]] : []))
}

export type LiveTab = { handle: string; selected: boolean; targetId: string; title: string; url: string }

type TabsDatabase = Pick<PrismaClient, 'cloudBrowserSession'> | Prisma.TransactionClient

const loadSession = (prisma: TabsDatabase, sessionId: string) =>
  prisma.cloudBrowserSession.findUnique({
    where: { id: sessionId },
    select: { selectedTargetId: true, tabHandles: true },
  })

/**
 * Merge placed tabs into the session's map — a restore, a resume, a new tab —
 * and optionally move the selection. Called by whoever opened the tabs, while
 * it is the only one driving the session.
 */
export const recordTabHandles = async (
  prisma: TabsDatabase,
  input: {
    placed: ReadonlyArray<{ handle: string; targetId: string }>
    selectedTargetId?: string | null
    sessionId: string
  },
): Promise<void> => {
  const session = await loadSession(prisma, input.sessionId)
  if (!session) return
  const handles = readTabHandles(session.tabHandles)
  for (const tab of input.placed) handles[tab.targetId] = tab.handle
  await prisma.cloudBrowserSession.update({
    where: { id: input.sessionId },
    data: {
      tabHandles: handles,
      ...(input.selectedTargetId === undefined ? {} : { selectedTargetId: input.selectedTargetId }),
    },
  })
}

/**
 * The live browser's tabs, each with its handle. A tab the map does not know
 * yet — a popup, a tab a page opened — gets one now, and a closed tab's handle
 * leaves the map; the map is written only when it changed.
 */
export const liveTabs = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string },
): Promise<LiveTab[]> => {
  const [session, targets] = await Promise.all([loadSession(prisma, input.sessionId), input.cdp.targets()])
  if (!session) return []
  const known = readTabHandles(session.tabHandles)
  const pages = targets.filter((target) => target.type === 'page')
  const handles: Record<string, string> = {}
  for (const page of pages) handles[page.targetId] = known[page.targetId] ?? newTabHandle()
  const changed = Object.keys(handles).length !== Object.keys(known).length
    || Object.entries(handles).some(([targetId, handle]) => known[targetId] !== handle)
  const selected = input.cdp.pageTargetId?.() ?? session.selectedTargetId
  if (changed) {
    await prisma.cloudBrowserSession.update({ where: { id: input.sessionId }, data: { tabHandles: handles } })
  }
  return pages.map((page) => ({
    handle: handles[page.targetId]!,
    selected: page.targetId === selected,
    targetId: page.targetId,
    title: page.title,
    url: page.url,
  }))
}

const select = async (prisma: TabsDatabase, input: { cdp: CdpClient; sessionId: string; tab: LiveTab }) => {
  // Brought to the front as well as attached: the agent's next verbs drive
  // it, and a reconnecting worker attaches to it (`selectedTargetId`).
  await input.cdp.activatePage(input.tab.targetId)
  await prisma.cloudBrowserSession.update({
    where: { id: input.sessionId },
    data: { selectedTargetId: input.tab.targetId },
  })
  return { ...input.tab, selected: true }
}

/** Make a tab the one the agent's verbs drive. Null when the handle is not this browser's. */
export const selectLiveTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; handle: string; sessionId: string },
): Promise<LiveTab | null> => {
  const tab = (await liveTabs(prisma, input)).find((row) => row.handle === input.handle)
  return tab ? select(prisma, { ...input, tab }) : null
}

/** A new blank tab, selected. Its address comes from the agent's next navigation. */
export const openLiveTab = async (
  prisma: TabsDatabase,
  input: { cdp: CdpClient; sessionId: string },
): Promise<LiveTab> => {
  const created = await input.cdp.call('Target.createTarget', { url: 'about:blank' }, { sessionId: null })
  const targetId = created.targetId
  if (typeof targetId !== 'string') throw new Error('The browser did not open a tab.')
  const handle = newTabHandle()
  await recordTabHandles(prisma, { placed: [{ handle, targetId }], sessionId: input.sessionId })
  return select(prisma, {
    ...input,
    tab: { handle, selected: false, targetId, title: '', url: 'about:blank' },
  })
}

/**
 * Close one of the live browser's tabs. The last tab is never closed here —
 * a browser with no page has nothing to attach to; `browser_close` ends it.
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
  const session = await loadSession(prisma, input.sessionId)
  const handles = readTabHandles(session?.tabHandles)
  delete handles[tab.targetId]
  await prisma.cloudBrowserSession.update({ where: { id: input.sessionId }, data: { tabHandles: handles } })
  return { closed: tab, selected, status: 'closed' }
}
