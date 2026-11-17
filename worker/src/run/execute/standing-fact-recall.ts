import { loadThoughtDisclosureLineage, thoughtIdsInTeam, type AccessibleScopes,
  type ThoughtDisclosureLineage } from '@nessie/memory'

import { isSuppressedMemory, retainThoughtsWithLineage } from './memory-lineage.js'
import { standingFactCandidates, type StandingFact } from './standing-facts.js'
import type { ExecutionDependencies } from './types.js'

type Queryable = ExecutionDependencies['searchConfig']['pool']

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
    /** The room the reply goes to. */
    channelId: string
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
