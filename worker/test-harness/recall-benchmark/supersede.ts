import { DUPLICATE_SIMILARITY, SUPERSEDE_SIMILARITY } from '@nessie/memory'

import { cosine, type EmbeddingCache } from './embeddings.js'
import type { BenchCorpus, BenchMemory } from './types.js'

/**
 * Would a changed process replace the old one by itself? `decideMemoryMerge`
 * supersedes without a model call only when the new memory's nearest neighbour
 * in its audience is the old one, at `SUPERSEDE_SIMILARITY` or more, with the
 * same kind and the same "about". Each chain's versions share kind and "about"
 * here, so this measures the two conditions an embedding decides.
 */

export type SupersedeCheck = {
  newer: string; older: string
  /** Cosine between the two versions. */
  similarity: number
  /** What the rule would compare the new memory with: its nearest neighbour in the store. */
  nearest: { id: string; similarity: number }
  outcome: 'supersedes' | 'updates_in_place' | 'kept_beside' | 'compared_with_another'
}

export const supersedeChecks = (corpus: BenchCorpus, store: readonly BenchMemory[],
  cache: EmbeddingCache): SupersedeCheck[] => {
  const tag = cache.tagFor('thoughts', 'passage')
  const vectors = new Map(store.map(memory => [memory.id, cache.get(tag, memory.text)]))
  const live = new Set(store.map(memory => memory.id))
  return corpus.core.filter(memory => memory.supersededBy !== null).map(older => {
    const newer = older.supersededBy!
    const target = vectors.get(newer)!
    // The store as it stood when the newer version was filed: everything but itself and any later version.
    const later = new Set<string>([newer])
    for (let next = corpus.core.find(memory => memory.id === newer)?.supersededBy ?? null; next;
      next = corpus.core.find(memory => memory.id === next)?.supersededBy ?? null) later.add(next)
    let nearest = { id: '', similarity: -1 }
    for (const [id, vector] of vectors) {
      if (later.has(id) || !live.has(id)) continue
      const similarity = cosine(target, vector)
      if (similarity > nearest.similarity) nearest = { id, similarity }
    }
    const similarity = cosine(target, vectors.get(older.id)!)
    const outcome: SupersedeCheck['outcome'] = nearest.id !== older.id ? 'compared_with_another'
      : similarity >= DUPLICATE_SIMILARITY ? 'updates_in_place'
        : similarity >= SUPERSEDE_SIMILARITY ? 'supersedes' : 'kept_beside'
    return { newer, older: older.id, similarity, nearest, outcome }
  })
}
