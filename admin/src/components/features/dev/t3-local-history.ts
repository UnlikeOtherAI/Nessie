import type { T3ProjectedTurnItemRow as Row } from './T3TurnItemRow'

export const rowKey = (row: Row) => `${row.sourceThreadId}:${row.sourceItemId}`

type Timeline = {
  items: Row[]
  hasMoreHistory: boolean
  historyCursor?: string | null
  environmentId: string | null
  bridgeReady: boolean
  snapshotSequence?: number | null
  bridgeError?: string | null
}
type Page = { items: Row[]; nextCursor: string | null; hasMoreHistory: boolean }

// Positions are local to a single page. Preserve the server's order, with the
// live version winning at a page boundary, even when a run is still streaming.
function join(earlier: Row[], later: Row[]) {
  const rows = new Map<string, Row>()
  for (const row of earlier) rows.set(rowKey(row), row)
  for (const row of later) rows.set(rowKey(row), row)
  return [...rows.values()]
}

export function refreshTimeline<T extends Timeline>(previous: T | undefined, current: T): T {
  if (previous?.bridgeReady && previous.environmentId && previous.environmentId === current.environmentId) {
    if (current.bridgeError && !current.bridgeReady && !current.items.length) {
      return { ...previous, bridgeError: current.bridgeError, canSend: false, runtimeRequests: [] }
    }
    if (current.snapshotSequence != null && previous.snapshotSequence != null
      && current.snapshotSequence < previous.snapshotSequence) {
      return { ...previous, canSend: false, runtimeRequests: [] }
    }
  }
  if (!previous?.bridgeReady || !current.bridgeReady || previous.environmentId !== current.environmentId
    || !current.hasMoreHistory || !current.items.length) return current
  const first = rowKey(current.items[0]!)
  const start = previous.items.findIndex(row => rowKey(row) === first)
  if (start < 0) return current
  return {
    ...current,
    items: join(previous.items.slice(0, start), current.items),
    historyCursor: previous.historyCursor,
    hasMoreHistory: previous.hasMoreHistory,
  }
}

export function prependPage<T extends Timeline>(current: T, cursor: string, page: Page): T {
  if (current.historyCursor !== cursor) return current
  return {
    ...current,
    items: join(page.items, current.items),
    historyCursor: page.nextCursor,
    hasMoreHistory: Boolean(page.nextCursor && page.hasMoreHistory),
  }
}

export function deferredWork(row: Row) {
  const value = row.item.deferredWork
  if (value && typeof value === 'object' && 'cursor' in value && typeof value.cursor === 'string'
    && 'lastOrdinal' in value && typeof value.lastOrdinal === 'number') {
    return { cursor: value.cursor, lastOrdinal: value.lastOrdinal }
  }
  return null
}

export type WorkPages = Record<string, { initial: string; next: string | null; rows: Row[] }>

export function addWorkPage(pages: WorkPages, anchor: Row, cursor: string, page: Page): WorkPages {
  const work = deferredWork(anchor)
  if (!work) return pages
  const key = rowKey(anchor)
  const old = pages[key]
  const previous = old?.initial === work.cursor ? old : null
  if ((previous ? previous.next : work.cursor) !== cursor) return pages
  const rows = page.items.filter(row => row.sourceThreadId === anchor.sourceThreadId
    && typeof row.item.ordinal === 'number' && typeof anchor.item.ordinal === 'number'
    && row.item.ordinal >= anchor.item.ordinal && row.item.ordinal <= work.lastOrdinal)
  return { ...pages, [key]: { initial: work.cursor, next: page.nextCursor, rows: join(rows, previous?.rows ?? []) } }
}

export function expandWork(items: Row[], pages: WorkPages): Row[] {
  const result: Row[] = []
  for (let index = 0; index < items.length; index++) {
    const row = items[index]!
    const page = pages[rowKey(row)]
    const work = deferredWork(row)
    if (!work || page?.initial !== work.cursor) {
      result.push(row)
      continue
    }
    const item = { ...row.item }
    if (page.next) item.deferredWork = { ...work, cursor: page.next }
    else delete item.deferredWork
    const section = [{ ...row, item }]
    while (index + 1 < items.length) {
      const next = items[index + 1]!
      if (next.sourceThreadId !== row.sourceThreadId || next.visibility === 'synthetic'
        || typeof next.item.ordinal !== 'number' || next.item.ordinal > work.lastOrdinal) break
      section.push(next)
      index++
    }
    result.push(...join(page.rows, section).sort((a, b) => Number(a.item.ordinal) - Number(b.item.ordinal)))
  }
  return result
}

/** The dispatch id is echoed in the legacy message and the projected item feeds. */
export const receivedT3Messages = (items: Row[], messages: { id: string }[]) =>
  new Set([...items.map(row => row.item.messageId), ...messages.map(row => row.id)])
