import type { CaptureConfig, CaptureThoughtInput, CapturedThought } from './capture.js'
import { captureThought } from './capture.js'
import { decideMemoryMerge, refreshRepeatedMemory, supersedeMemory } from './consolidation-filing.js'
import { computeFingerprint } from './fingerprint.js'
import { withTransaction } from './transaction.js'

type MergeInput = Parameters<typeof decideMemoryMerge>[1]

/** Publish a successor and retire its predecessors in one serialized, retryable transition. */
export const commitConsolidatedMemory = async (
  config: CaptureConfig,
  input: { capture: CaptureThoughtInput; merge: MergeInput; runId: string },
): Promise<{ thought: CapturedThought | null; repeated: boolean; superseded: number }> =>
  withTransaction(config.pool, async (client) => {
    const { capture, merge, runId } = input
    const audienceKey = JSON.stringify([merge.organizationId, merge.teamId,
      merge.audienceType, merge.audienceId, capture.privateToAgentId ?? null])
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [audienceKey])
    const writeKey = computeFingerprint(JSON.stringify([runId, audienceKey, capture.content]))
    // Even a subsequently retired successor proves this job already committed. An old
    // retry must not resurrect it or replace a later correction.
    const committed = await client.query(`SELECT id FROM thoughts
      WHERE organization_id = $1::uuid AND metadata->'consolidation_write_keys' ? $2 LIMIT 1`,
    [merge.organizationId, writeKey])
    if (committed.rows.length) return { thought: null, repeated: true, superseded: 0 }

    const decision = await decideMemoryMerge(client, merge)
    const thought = decision.action === 'update' ? null : await captureThought({
      ...capture,
      metadata: { ...capture.metadata,
        ...(decision.action === 'supersede' ? { supersedes: decision.thoughtId } : {}) },
    }, { ...config, transaction: client })
    const successorId = thought?.id ?? (decision.action === 'update' ? decision.thoughtId : null)
    if (!successorId) throw new Error('Consolidation did not produce a successor')
    if (decision.action === 'update') await refreshRepeatedMemory(client, {
      importance: capture.importance ?? 0.5, runId, thoughtId: successorId,
    })
    // Duplicates still finish every named retirement. They do not skip the transition.
    const predecessors = new Set(merge.supersedes ?? [])
    if (decision.action === 'supersede') predecessors.add(decision.thoughtId)
    predecessors.delete(successorId)
    let superseded = 0
    for (const id of [...predecessors].sort()) {
      const named = await decideMemoryMerge(client, { ...merge, cardSlot: null, embedding: null, supersedes: [id] })
      if (named.action !== 'supersede' || named.thoughtId === successorId) continue
      await supersedeMemory(client, { supersededBy: successorId, thoughtId: named.thoughtId })
      superseded += 1
    }
    await client.query(`UPDATE thoughts SET metadata = COALESCE(metadata, '{}'::jsonb)
      || jsonb_build_object('consolidation_write_keys',
        COALESCE(metadata->'consolidation_write_keys', '[]'::jsonb) || to_jsonb($2::text))
      WHERE id = $1::uuid`, [successorId, writeKey])
    return { thought, repeated: decision.action === 'update', superseded }
  })
