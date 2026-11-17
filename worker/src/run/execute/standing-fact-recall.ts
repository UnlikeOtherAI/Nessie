import { loadThoughtDisclosureLineage, thoughtIdsInTeam, type AccessibleScopes, type SearchResult,
  type ThoughtDisclosureLineage } from '@nessie/memory'

import { MAX_STANDING_FACTS } from './memory-budget.js'
import { isSuppressedMemory, retainThoughtsWithLineage } from './memory-lineage.js'
import { STANDING_FACT_KINDS, type StandingFact } from './standing-facts.js'
import type { ExecutionDependencies } from './types.js'

type Queryable = ExecutionDependencies['searchConfig']['pool']

/**
 * The keyed read behind a person's standing facts (`standing-facts.ts`). The
 * audiences are the ones the search itself was given, so this reads nothing
 * the search could not have returned. A card slot has its own path and is left
 * to it.
 */
export const standingFactCandidates = async (
  db: Queryable,
  input: { agentId: string; organizationId: string; scopes: AccessibleScopes; userId: string },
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
    ORDER BY t.created_at DESC, t.id LIMIT $7`,
  [input.organizationId, input.userId, [...STANDING_FACT_KINDS], input.agentId, input.scopes.audienceTypes,
    input.scopes.audienceIds, MAX_STANDING_FACTS])
  return (result.rows as SearchResult[]).map((row) => ({ ...row, standing: true }))
}

/** What one recall may load by key, before the block decides how much of it fits. */
export type StandingFacts = { facts: StandingFact[]; lineages: ThoughtDisclosureLineage[] }

/**
 * The asking person's standing facts in the audiences a recall searched, newest
 * first, held to the gates its ranked results passed: the run's team, a live
 * unsuppressed record, and `admit` on each fact's whole lineage. `shown` holds
 * what the search already took. Nothing here enters the run: the caller admits
 * the lineage of the facts its block keeps.
 */
export const recallStandingFacts = async (
  db: Queryable,
  input: {
    admit: (lineage: ThoughtDisclosureLineage) => boolean
    agentId: string
    organizationId: string
    scopes: AccessibleScopes
    shown: ReadonlySet<string>
    teamId: string | null
    userId: string
  },
): Promise<StandingFacts> => {
  const found = (await standingFactCandidates(db, input))
    .filter((fact) => !input.shown.has(fact.id) && !isSuppressedMemory(fact.metadata))
  if (found.length === 0) return { facts: [], lineages: [] }
  const inTeam = await thoughtIdsInTeam(db, found.map((fact) => fact.id), input.teamId)
  const retained = found.filter((fact) => inTeam.has(fact.id))
  const lineages = (await loadThoughtDisclosureLineage(db, retained.map((fact) => fact.id))).filter(input.admit)
  const facts = retainThoughtsWithLineage(retained, lineages)
  const kept = new Set(facts.map((fact) => fact.id))
  return { facts, lineages: lineages.filter((lineage) => kept.has(lineage.thoughtId)) }
}
