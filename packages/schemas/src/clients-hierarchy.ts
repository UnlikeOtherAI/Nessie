export const CLIENT_HIERARCHY_MAX_DEPTH = 20
export const CLIENT_HIERARCHY_MAX_NODES = 500
export const CLIENT_HIERARCHY_MAX_PAGES = 20
export type ClientHierarchyPage = { ids: string[]; cursor: string | null; complete: boolean }
export type ClientParentVerdict = 'safe' | 'cycle' | 'incomplete'

/** A bounded, live preflight; the upstream API still owns concurrency and atomicity. */
export const clientParentVerdict = async (input: {
  childId: string; parentId: string;
  parents: (id: string, cursor: string | null) => Promise<ClientHierarchyPage>;
}): Promise<ClientParentVerdict> => {
  if (input.childId === input.parentId) return 'cycle'
  const seen = new Set<string>(); const visiting = new Set<string>(); let pages = 0
  const walk = async (id: string, depth: number): Promise<ClientParentVerdict> => {
    if (id === input.childId || visiting.has(id)) return 'cycle'
    if (seen.has(id)) return 'safe'
    if (depth > CLIENT_HIERARCHY_MAX_DEPTH || seen.size >= CLIENT_HIERARCHY_MAX_NODES) return 'incomplete'
    seen.add(id); visiting.add(id)
    let cursor: string | null = null
    do {
      if (++pages > CLIENT_HIERARCHY_MAX_PAGES) return 'incomplete'
      const page = await input.parents(id, cursor)
      if (!page.complete || page.ids.length + seen.size > CLIENT_HIERARCHY_MAX_NODES) return 'incomplete'
      for (const parent of page.ids) {
        const verdict = await walk(parent, depth + 1)
        if (verdict !== 'safe') return verdict
      }
      if (page.cursor !== null && page.cursor === cursor) return 'incomplete'
      cursor = page.cursor
    } while (cursor !== null)
    visiting.delete(id)
    return 'safe'
  }
  return walk(input.parentId, 1)
}
