import type { AccessibleScopes, SearchResult } from '@nessie/memory'

import type { MemoryEntry } from './memory-budget.js'

/**
 * Standing facts about the person asking: what they said in passing about
 * themselves (a diet, the hours they are away, a spending limit), which a
 * later request about something else should respect. No question is similar
 * to such a fact, so a ranked search does not find it: on the recall
 * benchmark it came back for 0% to 5% of the requests it should change
 * (docs/testing/memory-recall-benchmark.md → "Buried clues"). Recall therefore
 * reads them by key, beside the search (`recallStandingFacts`), and the memory
 * block gives them the room its ranked entries left (`packMemorySection`).
 *
 * The key is what consolidation recorded (`memoryMetadata`): the memory is
 * about its speaker (`subject`), that speaker is this person
 * (`subject_user_id`), and it is a fact or a preference rather than an episode
 * or a decision.
 */
export const STANDING_FACT_KINDS = ['knowledge', 'preference'] as const

/** At most this many standing facts are read and offered to the memory block. */
export const MAX_STANDING_FACTS = 20

/** A recalled thought read by key as the asking person's standing fact. */
export type StandingFact = SearchResult & { standing: true }

export const isStandingFact = (memory: object): memory is StandingFact =>
  (memory as { standing?: unknown }).standing === true

/** The line the block carries: the stored sentence names nobody, so the line says whom it is about. */
export const standingFactEntry = (memory: Pick<SearchResult, 'content' | 'id'>): MemoryEntry => ({
  id: memory.id,
  text: `About the person asking: ${memory.content.trim()}`,
  reference: `[memory ${memory.id}]`,
})

/**
 * The keyed read. Its audiences are the ones the search itself was given, and
 * it holds each row to the search's own row rules (`match_thoughts_in_scopes`):
 * live, not another agent's alone, and of an audience the room the reply goes
 * to may hear. So it reads nothing the search could not have returned. A card
 * slot has its own path and is left to it.
 */
export const standingFactCandidates = async (
  db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  input: { agentId: string; channelId: string; organizationId: string; scopes: AccessibleScopes; userId: string },
): Promise<StandingFact[]> => {
  const result = await db.query(`SELECT t.id::text AS id, t.content, t.owner_type AS "ownerType", t.visibility,
      t.importance, t.metadata, t.memory_type AS "memoryType", 1::float AS similarity, t.created_at::text AS "createdAt",
      (row_number() OVER (ORDER BY t.created_at DESC, t.id))::int AS "rankPosition", 'lexical' AS "retrievalMode"
    FROM thoughts t
    WHERE t.organization_id = $1::uuid AND t.deleted_at IS NULL
      AND t.metadata->>'subject' = 'person' AND t.metadata->>'subject_user_id' = $2
      AND t.metadata->>'kind' = ANY($3::text[]) AND NOT (t.metadata ? 'card_slot')
      AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $4::uuid)
      AND EXISTS (SELECT 1 FROM unnest($5::text[], $6::uuid[]) AS scope(kind, id)
        WHERE t.audience_type::text = scope.kind AND t.audience_id = scope.id)
      AND thought_audience_compatible_with_output(
        t.audience_type, t.audience_id, 'channel'::"ThoughtAudienceType", $8::uuid, t.organization_id)
    ORDER BY t.created_at DESC, t.id LIMIT $7`,
  [input.organizationId, input.userId, [...STANDING_FACT_KINDS], input.agentId, input.scopes.audienceTypes,
    input.scopes.audienceIds, MAX_STANDING_FACTS, input.channelId])
  return (result.rows as SearchResult[]).map((row) => ({ ...row, standing: true }))
}
