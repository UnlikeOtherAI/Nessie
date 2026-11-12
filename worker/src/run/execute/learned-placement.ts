import { loadThoughtDisclosureLineage, thoughtOfRecord,
  type AccessibleScopes, type ThoughtDisclosureLineage } from '@nessie/memory'
import type { Pool } from 'pg'
import type { LearnedRecall } from '../learned-memory.js'

/** Local lifecycle authority applies to every representation, including cached card revisions. */
export const placeLearnedRecall = async (
  db: Pick<Pool, 'query'>,
  recall: LearnedRecall,
  input: {
    admit: (lineage: ThoughtDisclosureLineage) => boolean
    agentId: string
    organizationId: string
    requested: boolean
    scopes: Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'>
    teamId: string
    userId: string
  },
): Promise<{ learned: LearnedRecall; lineages: ThoughtDisclosureLineage[] }> => {
  const ids = [...new Set([...recall.descriptors, ...recall.entries, ...recall.slots]
    .flatMap(item => thoughtOfRecord(item.recordId) ?? []))]
  const placed = new Map<string, ThoughtDisclosureLineage>()
  const slots = new Map<string, string>()
  if (ids.length) {
    const live = await db.query<{ id: string }>(`SELECT id FROM admitted_thought_candidates(
      $1::uuid, $2::uuid, $3::text[], $4::uuid[], $5::uuid) WHERE id = ANY($6::uuid[])`,
    [input.organizationId, input.teamId, input.scopes.audienceTypes,
      input.scopes.audienceIds, input.agentId, ids])
    for (const lineage of await loadThoughtDisclosureLineage(db, live.rows.map(row => row.id))) {
      if (input.admit(lineage)) placed.set(lineage.thoughtId, lineage)
    }
    // The four explicit personal slots retain their intended any-room semantics.
    // Their content must still be the asker's own active local slot in this team.
    const personal = await db.query<{ id: string; slot: string }>(`SELECT t.id, t.metadata->>'card_slot' AS slot
      FROM thoughts t LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.id = ANY($1::uuid[]) AND t.organization_id = $2::uuid AND memory_thought_is_active(t)
        AND (t.team_id = $3::uuid OR (t.team_id IS NULL AND p.team_id = $3::uuid))
        AND t.audience_type = 'user' AND t.audience_id = $4::uuid
        AND (t.private_to_agent_id IS NULL OR t.private_to_agent_id = $5::uuid)`,
    [ids, input.organizationId, input.teamId, input.userId, input.agentId])
    for (const row of personal.rows) slots.set(row.id, row.slot)
  }
  const readable = (recordId: string): boolean => {
    const thoughtId = thoughtOfRecord(recordId)
    return thoughtId ? placed.has(thoughtId) : true
  }
  const descriptors = recall.descriptors.filter(item => thoughtOfRecord(item.recordId)
    ? readable(item.recordId) : input.requested)
  const entries = recall.entries.filter(item => readable(item.recordId))
  const retainedSlots = recall.slots.filter(item => {
    const id = thoughtOfRecord(item.recordId)
    return id ? slots.has(id) && slots.get(id) === item.slot : true
  })
  const scopes = entries.flatMap(entry => entry.sources).flatMap(source => {
    const key = source.scopeKey
    const at = key?.indexOf(':') ?? -1
    return key && at > 0 ? [{ scopeType: key.slice(0, at), scopeId: key.slice(at + 1) }] : []
  })
  const keptIds = new Set([...descriptors, ...entries].flatMap(item => thoughtOfRecord(item.recordId) ?? []))
  return { learned: { ...recall, descriptors, entries, slots: retainedSlots, scopes },
    lineages: [...placed.values()].filter(lineage => keptIds.has(lineage.thoughtId)) }
}
