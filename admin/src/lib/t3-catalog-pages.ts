import { decodeT3CatalogReply, t3CatalogThreads, t3CatalogPageScope,
  type T3CatalogPage, type T3CatalogResult } from '@nessie/schemas/t3-session/catalog'

/** A failed or replaced source withdraws the entire loaded list. Never retain
 * successful old pages beside a denied/stale continuation. */
export function joinT3CatalogPages(pages: readonly T3CatalogResult[]) {
  const first = pages[0]
  if (!first || first.state !== 'available') return { state: first?.state ?? 'unavailable' } as const
  const rows = new Map<string, ReturnType<typeof t3CatalogThreads>[number]>()
  const identities = new Map<string, string>()
  for (const page of pages) {
    if (page.state !== 'available') return { state: page.state } as const
    if (t3CatalogPageScope(page) !== t3CatalogPageScope(first)) return { state: 'stale' } as const
    const reply = decodeT3CatalogReply(page.reply)
    if (reply.executorId !== page.executorId || reply.environmentId !== page.environmentId) return { state: 'stale' } as const
    for (const identity of page.identities) {
      const previous = identities.get(identity.threadId)
      if (previous && previous !== identity.sessionId) return { state: 'stale' } as const
      identities.set(identity.threadId, identity.sessionId)
    }
    for (const thread of t3CatalogThreads(reply)) {
      if (!identities.has(thread.id)) return { state: 'stale' } as const
      rows.set(thread.id, thread)
    }
  }
  return { state: 'available', first: first as T3CatalogPage,
    threads: [...rows.values()], identities } as const
}
