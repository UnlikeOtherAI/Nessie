import { learningMetadataOf, type SearchResult } from '@nessie/memory'

import { memoryEvidenceBody, memoryRecordKind } from '../memory-record-kind.js'
import { belowFloor, PROCEDURE_INDEX_FLOOR, type MemoryEntry } from './memory-budget.js'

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
      // A short label: an index entry is cut to a couple of hundred characters,
      // and the longer one left room for a title and nothing of the procedure.
      // The memory block says once that an index line is read before it is applied.
      : isSavedProcedure(memory)
        ? `Saved procedure (opening only, unverified): ${memory.content.trim()}`
      : memoryEvidenceBody(memory),
    reference: learning ? `[memory ${memory.id}, ${learning.state === 'active' ? 'active' : 'candidate'}]`
      : `[memory ${memory.id}]`,
    // A floor compares cosine relevance. The search's `similarity` is a fused rank
    // score of about 0.03 at best, so a floor never reads it; a thought whose
    // cosine is unknown carries no score and no floor drops it.
    ...(typeof memory.relevanceSimilarity === 'number' && Number.isFinite(memory.relevanceSimilarity)
      ? { score: memory.relevanceSimilarity } : learning ? { score: 0 } : {}),
  }
}

/**
 * The recalled thoughts the memory block's floors keep, in the order given.
 * The block never shows the rest, so the relevance judge is not asked about them.
 */
export const thoughtsAboveFloor = <Thought extends RecalledThought>(
  memories: readonly Thought[],
  thoughtFloor: number | null,
): Thought[] => memories.filter((memory) => !belowFloor(
  memoryIndexEntry(memory), learningMetadataOf(memory.metadata) ? PROCEDURE_INDEX_FLOOR : thoughtFloor))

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
