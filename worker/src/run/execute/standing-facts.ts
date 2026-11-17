import type { SearchResult } from '@nessie/memory'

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
