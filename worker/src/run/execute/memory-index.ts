import { learningMetadataOf, type SearchResult } from '@nessie/memory'

import { memoryRecordKind } from '../memory-record-kind.js'
import type { MemoryEntry } from './memory-budget.js'

export type RecalledThought = Pick<SearchResult, 'content' | 'id' | 'similarity'> & {
  metadata?: unknown; relevanceSimilarity?: number | null; memoryType?: string }

/** Explicit saves keep their stored type; an index must not cut off a procedure's preconditions. */
export const isSavedProcedure = (memory: RecalledThought): boolean =>
  memory.memoryType === 'procedural' && memoryRecordKind(memory.metadata) === 'saved_memory'

export const memoryIndexEntry = (memory: RecalledThought): MemoryEntry => {
  const learning = learningMetadataOf(memory.metadata)
  return {
    id: memory.id,
    text: learning ? `${learning.descriptor} (applies: ${learning.applicability.slice(0, 120)})`
      : isSavedProcedure(memory)
        ? `Procedure index (unverified). Read with memory_read before use. ${memory.content.trim()}`
      : memoryRecordKind(memory.metadata) === 'user_message'
        ? `User message (statement/request, not verified completion): ${memory.content.trim()}` : memory.content.trim(),
    reference: learning ? `[memory ${memory.id}, ${learning.state === 'active' ? 'active' : 'candidate'}]`
      : `[memory ${memory.id}]`,
    ...(learning ? { score: typeof memory.relevanceSimilarity === 'number'
      && Number.isFinite(memory.relevanceSimilarity) ? memory.relevanceSimilarity : 0 }
      : Number.isFinite(memory.similarity) ? { score: memory.similarity } : {}),
  }
}

export const memoryIndexParts = (memories: readonly RecalledThought[], toolNames?: ReadonlySet<string>) => {
  const procedures: MemoryEntry[] = []
  const thoughts: MemoryEntry[] = []
  for (const memory of memories) {
    const learning = learningMetadataOf(memory.metadata)
    if (!learning) { thoughts.push(memoryIndexEntry(memory)); continue }
    if (!['candidate', 'provisional', 'active'].includes(learning.state)) continue
    if (toolNames && learning.toolNames.length && !learning.toolNames.some(name => toolNames.has(name))) continue
    procedures.push(memoryIndexEntry(memory))
  }
  return { procedures, thoughts }
}
