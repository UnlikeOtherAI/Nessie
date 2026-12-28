import type { T3ThreadOrganizeState } from '@nessie/schemas'
import { decodeT3CatalogReply, t3CatalogThreads, t3CatalogPageScope, T3CatalogQuerySchema,
  type T3CatalogPage, type T3CatalogQuery, type T3CatalogReply, type T3CatalogResult } from '@nessie/schemas/t3-session/catalog'

const cursorSchema = T3CatalogQuerySchema.innerType().shape.cursor.unwrap()

/** Keep every returned page. Stop only the next request, including when a
 * refresh rebuilds a shorter sequence than the one currently on screen. */
export function nextT3CatalogCursor(view: T3CatalogQuery['view'], page: T3CatalogResult,
  requested: readonly (string | undefined)[]) {
  if (view !== 'active' || page.state !== 'available') return undefined
  const cursor = page.nextCursor
  if (!cursor || requested.includes(cursor) || !cursorSchema.safeParse(cursor).success) return undefined
  return cursor
}

type ArchivedProject = Extract<T3CatalogReply, {
  method: 'orchestration.getArchivedShellSnapshot'
}>['result']['projects'][number]

/** A failed or replaced source withdraws the entire loaded list. Never retain
 * successful old pages beside a denied/stale continuation. */
export function joinT3CatalogPages(pages: readonly T3CatalogResult[]) {
  const first = pages[0]
  if (!first || first.state !== 'available') return { state: first?.state ?? 'unavailable' } as const
  const rows = new Map<string, ReturnType<typeof t3CatalogThreads>[number]>()
  const projects = new Map<string, ArchivedProject>()
  const identities = new Map<string, string>()
  const organize = new Map<string, T3ThreadOrganizeState>()
  for (const page of pages) {
    if (page.state !== 'available') return { state: page.state } as const
    if (t3CatalogPageScope(page) !== t3CatalogPageScope(first)) return { state: 'stale' } as const
    const reply = decodeT3CatalogReply(page.reply)
    if (reply.executorId !== page.executorId || reply.environmentId !== page.environmentId) return { state: 'stale' } as const
    if (reply.kind === 'result' && reply.method === 'orchestration.getArchivedShellSnapshot') {
      for (const project of reply.result.projects) projects.set(project.id, project)
    }
    for (const identity of page.identities) {
      const previous = identities.get(identity.threadId)
      if (previous && previous !== identity.sessionId) return { state: 'stale' } as const
      identities.set(identity.threadId, identity.sessionId)
      if (identity.organize) organize.set(identity.threadId, identity.organize)
    }
    for (const thread of t3CatalogThreads(reply)) {
      if (!identities.has(thread.id)) return { state: 'stale' } as const
      rows.set(thread.id, thread)
    }
  }
  return { state: 'available', first: first as T3CatalogPage,
    threads: [...rows.values()], projects: [...projects.values()], identities, organize } as const
}
