import { learningTransition, type LearningEvent } from '@remember-ninja/learning'

import { learningMetadataOf } from './learning-record.js'

type Db = { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }

/** Call inside the ledger/person-decision transaction. Offline success never grants activation. */
export const applyLocalLearningEvent = async (
  db: Db, input: { organizationId: string; thoughtId: string; event: LearningEvent },
): Promise<void> => {
  const { rows } = await db.query(`SELECT metadata FROM thoughts
    WHERE id = $1::uuid AND organization_id = $2::uuid AND deleted_at IS NULL FOR UPDATE`,
  [input.thoughtId, input.organizationId])
  const metadata = (rows[0] as { metadata: Record<string, unknown> } | undefined)?.metadata
  const learning = learningMetadataOf(metadata)
  if (!learning || !metadata) return
  // A configured service's revision remains its authority even while it is unreachable.
  if (typeof metadata['remember_revision_id'] === 'string') return
  if (input.event.type === 'outcome' && input.event.outcome === 'pass') return
  const next = learningTransition({ state: learning.state, reason: null, role: learning.kind,
    risk: 'read_only', passedRunIds: [] }, input.event)
  if (next.state === learning.state) return
  await db.query(`UPDATE thoughts SET metadata = jsonb_set(metadata, '{learning}', $3::jsonb), updated_at = now()
    WHERE id = $1::uuid AND organization_id = $2::uuid AND deleted_at IS NULL`,
  [input.thoughtId, input.organizationId, JSON.stringify({ ...learning, state: next.state,
    stateReason: next.reason, stateAt: Date.now() })])
}
