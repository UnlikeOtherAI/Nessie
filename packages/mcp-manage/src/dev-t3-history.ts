import type { DevT3ReadPage as Page } from './dev-t3-client.js'

export type T3ReadWindow = {
  limit: number
  beforePosition?: number
  afterPosition?: number
  messages?: boolean
  /** For ticket continuation proof, stop at the previously recorded local turn. */
  untilRunId?: string
}

type Cursor = { beforePosition?: number; afterPosition?: number }

/** Older peers start at the beginning. Current T3 returns a byte-limited tail by default.
 * Keep the newest header when paging backwards. Count hidden rows before filtering. */
export async function readT3Window(threadId: string, args: T3ReadWindow,
  request: (cursor: Cursor) => Promise<Page>, invalid: () => Error) {
  const read = async (cursor: Cursor): Promise<Page> => {
    const p = await request(cursor)
    if (p.thread.threadId !== threadId) throw invalid()
    if (cursor.beforePosition !== undefined || (cursor.afterPosition === undefined && p.earlierPosition != null)) {
      // A skipped prefix could contain the message that makes the next turn private.
      if (p.earlierPosition != null && p.earlierPosition !== p.items[0]?.position) throw invalid()
      if (p.items.some((item, index) => index > 0 && p.items[index - 1]!.position >= item.position)) throw invalid()
    }
    // T3 omits both open fields for closed-only history on the newest
    // uncursored page. On cursor pages the same shape says nothing.
    const t = p.thread
    if (cursor.afterPosition === undefined && cursor.beforePosition === undefined && !p.hasMore
      && (t.pullRequestCount ?? 0) > 0 && t.openPullRequestCount === undefined && t.pullRequests === undefined) {
      return { ...p, thread: { ...t, openPullRequestCount: 0 } }
    }
    return p
  }
  const local = (item: Page['items'][number]) => item.sourceThreadId === threadId && item.visibility === 'local'
  let page = await read(args.afterPosition === undefined ? {} : { afterPosition: args.afterPosition })
  const before = args.beforePosition
  if (before === undefined) return { ...page, items: page.items.filter(local),
    earlierPosition: page.earlierPosition ?? null }

  let items = page.items.filter(item => item.position < before)
  let earlier = false
  if (page.earlierPosition != null && args.afterPosition === undefined) {
    let cursor: number | null = Math.min(before, page.earlierPosition)
    while (cursor !== null && cursor > 0 && items.length < args.limit
      && !(args.untilRunId && items.some(row => local(row) && row.runId === args.untilRunId))) {
      const end: number = cursor
      const previous = await read({ beforePosition: end })
      if (previous.thread.projectId !== page.thread.projectId
        || previous.items.some(row => row.position >= end)) throw invalid()
      items = [...previous.items, ...items]
      cursor = previous.earlierPosition ?? null
    }
    earlier = cursor !== null && cursor > 0
  } else {
    while (page.hasMore && (page.nextPosition ?? -1) < before) {
      if (page.nextPosition === null) throw invalid()
      const cursor = page.nextPosition
      page = await read({ afterPosition: cursor })
      if (page.hasMore && (page.nextPosition ?? -1) <= cursor) throw invalid()
      items.push(...page.items.filter(row => row.position < before))
      if (items.length > args.limit) { earlier = true; items = items.slice(-args.limit) }
    }
  }
  if (items.length > args.limit) { earlier = true; items = items.slice(-args.limit) }
  return { ...page, earlierPosition: earlier ? items[0]?.position ?? null : null,
    nextPosition: items.at(-1)?.position ?? null, items: items.filter(local) }
}
