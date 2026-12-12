import { isSearchKind, SEARCH_KINDS, type EntitySearchHit, type SearchKind } from '@nessie/schemas'

export type SearchHitGroup = {
  kind: SearchKind
  hits: EntitySearchHit[]
}

/** Group admitted hits by kind in `SEARCH_KINDS` order, keeping each kind's own rank order. */
export const groupSearchHits = (
  hits: readonly EntitySearchHit[],
  options: { perKind?: number; excludeIds?: ReadonlySet<string> } = {},
): SearchHitGroup[] => {
  const byKind = new Map<SearchKind, EntitySearchHit[]>()
  for (const hit of hits) {
    if (!isSearchKind(hit.card.ref.kind)) continue
    const kind = hit.card.ref.kind
    const key = `${kind}:${hit.card.ref.id}`
    if (options.excludeIds?.has(key)) continue
    const list = byKind.get(kind) ?? []
    if (options.perKind !== undefined && list.length >= options.perKind) continue
    list.push(hit)
    byKind.set(kind, list)
  }
  return SEARCH_KINDS.flatMap((kind) => {
    const grouped = byKind.get(kind)
    return grouped && grouped.length > 0 ? [{ kind, hits: grouped }] : []
  })
}

export const hitKey = (hit: EntitySearchHit): string => `${hit.card.ref.kind}:${hit.card.ref.id}`
