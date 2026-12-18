import type { RunMemoryConsolidateJobPayload } from '@nessie/schemas'

import type { CaptureConfig } from './capture.js'
import type { ConsolidationRunContext } from './consolidate.js'
import { audienceOf, type MemoryWrite } from './consolidation-writes.js'
import { loadHeldMemories } from './held-memories.js'
import { checkMemorySave, type SaveCheck } from './save-check.js'

/** A run files up to four memories, so each is compared with fewer than an explicit save is. */
const HELD_PER_WRITE = 5

/**
 * Jev's reading of what a finished run is about to file, taken before the
 * filing transaction opens (docs/standards/agent-memories.md → "Before a
 * memory is saved"). Null for a write that is not compared: a card slot is
 * keyed, a learned document has its own revisions, an episode records one run,
 * and a memory the conversation already named its predecessor for is settled.
 * The similarity thresholds then decide, as they do for an unsure answer. A
 * person's own memory is compared only with what they are remembered by from
 * this same conversation: the filing of one never reads another's.
 */
export const checkConsolidationWrites = async (
  config: CaptureConfig,
  input: {
    embeddings: readonly (number[] | null)[]
    origin: RunMemoryConsolidateJobPayload['origin']
    run: ConsolidationRunContext
    teamId: string
    writes: readonly MemoryWrite[]
  },
): Promise<(SaveCheck | null)[]> => {
  const client = config.decisionClient
  if (!client) return input.writes.map(() => null)
  return Promise.all(input.writes.map(async (write, index) => {
    const { candidate } = write
    const audience = audienceOf(write, input.run)
    if (audience.cardSlot || candidate.learning || candidate.episode || candidate.kind === 'experience'
      || candidate.replaces?.length) return null
    try {
      const held = await loadHeldMemories(config.pool, {
        audienceId: audience.audienceId, audienceType: audience.audienceType, channelId: input.run.channel_id,
        embedding: input.embeddings[index] ?? null, embeddingModel: config.modelClient.embeddingModel,
        kind: candidate.kind, limit: HELD_PER_WRITE, organizationId: input.run.organization_id,
        subjectUserId: write.subjectUserId ?? null, teamId: input.teamId,
      })
      if (held.length === 0) return null
      return await checkMemorySave((question) => client.evaluate({ ...question, usage: input.origin }),
        { held, proposed: write.text })
    } catch (error) {
      console.warn('[memory] held memories could not be compared:', error instanceof Error ? error.name : 'unknown')
      return null
    }
  }))
}
