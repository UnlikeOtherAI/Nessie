import type { PaginationMeta } from '@nessie/schemas'

/** A whole-inventory reader must never mistake a broken page for completion. */
export class IncompleteInventoryError extends Error {
  constructor() {
    super('The inventory could not be read completely.')
    this.name = 'IncompleteInventoryError'
  }
}

/** Per read, not per hook: refetches start an independent cursor walk. */
export const createPageContinuation = () => {
  const visited = new Set<string>()
  return (meta: PaginationMeta | undefined): string | undefined => {
    if (!meta || typeof meta.hasMore !== 'boolean') throw new IncompleteInventoryError()
    if (!meta.hasMore) {
      if (meta.nextCursor !== null) throw new IncompleteInventoryError()
      return undefined
    }
    const cursor = meta.nextCursor
    if (typeof cursor !== 'string' || !cursor.trim() || visited.has(cursor)) throw new IncompleteInventoryError()
    visited.add(cursor)
    return cursor
  }
}
