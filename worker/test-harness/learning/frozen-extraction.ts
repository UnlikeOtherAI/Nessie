import { MemoryConsolidationExtractionSchema, type MemoryConsolidationExtraction } from '@nessie/schemas'
import type { ConsolidationCandidateExtractor, ConsolidationExtractionInput } from '@nessie/memory'
import type { AcquisitionProgress } from './acquisition-progress.js'

type Frozen = { input: ConsolidationExtractionInput } & (
  { output: MemoryConsolidationExtraction } | { failure: string })
export type ExtractionCache = Map<string, Frozen>
const signature = (input: ConsolidationExtractionInput) => JSON.stringify({ classify: input.classify,
  messages: input.messages.map(({ role, content }) => ({ role, content })),
  tools: input.tools?.map(({ name, succeeded }) => ({ name, succeeded })),
  existing: input.existing?.map(({ kind, descriptor }) => ({ kind, descriptor })) })

/** Causal arms reuse one writer result, then file it through each source run's real validation and gate. */
export const frozenExtractor = (cache: ExtractionCache, key: string,
  delegate: ConsolidationCandidateExtractor,
  observe?: (progress: AcquisitionProgress) => void): ConsolidationCandidateExtractor => async input => {
  const held = cache.get(key)
  if (!held) {
    try {
      const output = MemoryConsolidationExtractionSchema.parse(await delegate(input))
      cache.set(key, structuredClone({ input, output }))
      return output
    } catch (error) {
      cache.set(key, { input: structuredClone(input), failure: error instanceof Error ? error.name : 'unknown' })
      throw error
    }
  }
  if (signature(held.input) !== signature(input)) {
    observe?.({ stage: 'extraction', code: 'causal_history_mismatch' })
    throw new Error('Causal arms have different acquisition evidence.')
  }
  if ('failure' in held) {
    observe?.({ stage: 'extraction', code: 'frozen_failure' })
    throw new Error(`Frozen acquisition failed (${held.failure}).`)
  }
  const messageIds = new Map(held.input.messages.map((message, index) => [message.id, input.messages[index]!.id]))
  const previousIds = new Map((held.input.existing ?? []).map((memory, index) =>
    [memory.id, input.existing![index]!.id]))
  const mapId = (ids: Map<string, string>, id: string) => {
    const target = ids.get(id)
    if (!target) {
      observe?.({ stage: 'source', code: 'citation_outside_input' })
      throw new Error('The frozen extraction cites evidence outside the common history.')
    }
    return target
  }
  return { candidates: held.output.candidates.map(candidate => ({ ...structuredClone(candidate),
    sourceMessageIds: candidate.sourceMessageIds.map(id => mapId(messageIds, id)),
    ...(candidate.supersedes ? { supersedes: candidate.supersedes.map(id => mapId(previousIds, id)) } : {}) })) }
}
